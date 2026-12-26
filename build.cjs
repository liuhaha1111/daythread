const fs=require('node:fs'), path=require('node:path'), {buildSync}=require('esbuild');
const {spawnSync}=require('node:child_process');
process.chdir(__dirname);
if(process.argv[2]==='test'){
 const tests=fs.readdirSync('test').filter(x=>x.endsWith('.test.ts')).map(x=>{
    const outfile=path.join('.tests',x.replace(/\.ts$/,'.cjs'));
    buildSync({entryPoints:['test/'+x],bundle:true,platform:'node',outfile,format:'cjs'});
    return outfile;
 });
 if(!tests.length)throw new Error('No tests');
 const r=spawnSync(process.execPath,['--test',...tests],{stdio:'inherit'});
 process.exit(r.status??1);
}
const {id,name,description,version,minAppVersion}=require('./manifest.json');
if (!/^[A-Za-z0-9 +()-]+$/.test(name) || /obsidian|plugin/i.test(name)) {
  throw new Error('Use a Basic Latin plugin name. See https://docs.obsidian.md/manifest');
}
if (!description.endsWith('.') || description.length>250) throw new Error('Invalid plugin description');
if (version!==require('./package.json').version || require('./versions.json')[version]!==minAppVersion) {
  throw new Error('Versions do not match the plugin manifest');
}
if(!/^[a-z]+(-[a-z]+)*$/.test(id)) throw new Error('Invalid plugin ID');
const dir='dist/'+id+'/';
fs.mkdirSync(dir,{recursive:true});
const license=fs.readFileSync('LICENSE','utf8').replace(/\r\n/g,'\n').trimEnd();
buildSync({entryPoints:['src/main.ts'],bundle:true,platform:'browser',target:'es2020',format:'cjs',
  banner:{js:'/*!\n'+license+'\n*/'},
  external:['obsidian','@codemirror/*','@lezer/*'],outfile:dir+'main.js',logLevel:'info'});
fs.copyFileSync('manifest.json',dir+'manifest.json');
fs.writeFileSync(dir+'styles.css',['base.css','cards.css','axis.css'].map(f=>fs.readFileSync(f,'utf8').replace(/\r\n/g,'\n')).join('\n'));
// Keep the standard root-level plugin build for development and release checks.
for(const file of ['main.js','styles.css']) fs.copyFileSync(dir+file,file);
