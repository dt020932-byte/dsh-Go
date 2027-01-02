#!/usr/bin/env python3
# Runs only the generated fixture, with Node's iOS-like JIT and heap limits.
# The Linux resolver addon must be supplied through NODE_PATH; this is not an
# iPhone test and does not exercise native publication or Flutter networking.
import argparse,os,json,re,urllib.request,urllib.error,urllib.parse,subprocess,time,io,tarfile,gzip,hashlib,importlib.util
from pathlib import Path
parser=argparse.ArgumentParser(description='Live synthetic plugin regression. Mutates a disposable expanded runtime prefix; never point it at a real installation.')
parser.add_argument('scratch_prefix',type=Path);parser.add_argument('evidence',type=Path)
args=parser.parse_args()
repo=Path(__file__).resolve().parents[2];prefix=args.scratch_prefix.resolve();root=args.evidence.resolve();root.mkdir(parents=True,exist_ok=True)
home=root/('home-'+str(time.time_ns()));home.mkdir()
spec=importlib.util.spec_from_file_location('bundle',repo/'tooling/ios/bundle-private-plugin.py');bundle=importlib.util.module_from_spec(spec);spec.loader.exec_module(bundle)
name='ios-live-fixture';entry='ios-live-component'
manifest={'name':name,'version':'1.0.0','type':'module','exports':{'.':'./index.mjs','./package.json':'./package.json'},'peerDependencies':{'@deepseek-ai/schemastery':'*'},'dsh':{'bundle':{'patch':'cordis.patch.yml'}}}
blob=io.BytesIO()
with tarfile.open(fileobj=blob,mode='w') as tar:
 for filename,data in {'package.json':json.dumps(manifest),'cordis.patch.yml':json.dumps([{'insert':[{'id':entry,'name':name,'disabled':True}]}]),'index.mjs':'''import z from '@deepseek-ai/schemastery';
export const name='ios-live-component';
export const Config=z.object({message:z.string().default('before'),enabled:z.boolean().default(false)});
export function apply(ctx,config){ctx.effect(()=>{globalThis.__iosLiveFixture=config;return ()=>{delete globalThis.__iosLiveFixture}})}
'''}.items():
  data=data.encode();h=tarfile.TarInfo('package/'+filename);h.size=len(data);tar.addfile(h,io.BytesIO(data))
blob=gzip.compress(blob.getvalue());plugins=prefix/'runtime/ios/plugins'
for filename,data in [('bundled.tgz',blob),('bundled-archive.mjs',(repo/'runtime/ios/plugins/bundled-archive.mjs').read_bytes()),('preload.mjs',bundle.private_preload((repo/'runtime/ios/plugins/preload.mjs').read_text(),hashlib.sha256(blob).hexdigest()).replace('} catch {', '} catch(error) { console.error(error);').encode())]:
 p=plugins/filename;t=p.with_name(p.name+'.new');t.write_bytes(data);t.replace(p)
patch=root/'host.patch.json';patch.write_text(json.dumps([{'insert':[{'id':'dsh-go-bridge','name':str(prefix/'runtime/bridge/dsh-go-bridge/lib/index.js')}]}]))
env={k:v for k,v in os.environ.items() if not any(x in k.upper() for x in ['TOKEN','SECRET','KEY','PROXY'])};env.update(DSH_HOME=str(home),NODE_PATH=os.environ.get('NODE_PATH',''),DSH_TELEMETRY_DISABLED='1')
platform_preload=root/'platform.mjs'
platform_preload.write_text("import {createRequire} from 'node:module';\nconst require=createRequire("+json.dumps(str(prefix/'package.json'))+");require('node-addon-require-builtin').requireBuiltin('internal/modules/esm/resolve');\nObject.defineProperty(process,'platform',{value:'openharmony'});\nawait import("+json.dumps(str(prefix/'runtime/ohos/net/dsh-preload.mjs'))+");\nawait import("+json.dumps(str(plugins/'preload.mjs'))+");\n")
args=['node','--jitless','--max-old-space-size=256','--max-semi-space-size=4','--import',str(platform_preload),str(prefix/'node_modules/@deepseek-ai/dsh/lib/bin.js'),'web','--patch',str(patch),'--no-open','--host','127.0.0.1','--port','38986']
checks=[]
def check(label,condition):
 assert condition,label
 checks.append({'name':label,'status':'passed'});print(label,flush=True)
for cycle in range(2):
 log=root/'host.private.log'
 with log.open('w') as out:
  p=subprocess.Popen(args,env=env,cwd=prefix,stdout=out,stderr=subprocess.STDOUT)
  try:
   for _ in range(600):
    txt=log.read_text();m=re.search(r'token=([\w-]+)',txt)
    if m:break
    if p.poll() is not None:raise RuntimeError('host exited '+str(p.returncode))
    time.sleep(.1)
   else:raise TimeoutError('host readiness')
   op=urllib.request.build_opener(urllib.request.HTTPCookieProcessor());base='http://127.0.0.1:38986';op.open(base+'/?token='+m[1],timeout=15).read()
   def request(path,data=None):
    req=urllib.request.Request(base+path,data=None if data is None else json.dumps(data).encode(),headers={'Content-Type':'application/json'})
    with op.open(req,timeout=40) as response:return json.load(response)
   def rpc(method,args={}):
    result=request('/api/'+method,{'type':'client-request','rpcId':'synthetic-check','method':method,'payload':{'args':args}})['result']
    assert result['ok'],result
    return result['value']
   bundles=rpc('pluginManager/listBundles');(root/('bundles-'+str(cycle)+'.json')).write_text(json.dumps(bundles,indent=2))
   own=next(x for x in bundles if x['name']==name)
   check('synthetic package persists across restart' if cycle else 'bundled synthetic package appears in live list',own['enabled']==(cycle==0))
   if cycle:
    rpc('pluginManager/setBundleEnabled',{'name':name,'enabled':True})
    after=request(detail)
    check('internal settings persist across restart and bundle re-enable',after['value']['message']=='after' and after['value']['enabled'])
    continue
   components=rpc('pluginManager/listPlugins');(root/'plugins.json').write_text(json.dumps(components,indent=2))
   row=next(x for x in components if x.get('patchId')==entry)
   check('component starts disabled independently of bundle',not row['enabled'])
   answer=rpc('pluginManager/setPluginEnabled',{'id':row['entryId'],'enabled':True});(root/'enable.json').write_text(json.dumps(answer,indent=2))
   check('component can be enabled from detail page',answer.get('application')!='failed' and not answer.get('error'))
   config_entries=request('/dsh-go/v1/plugin-config')['entries'];(root/'entries.json').write_text(json.dumps(config_entries,indent=2))
   config_row=next(x for x in config_entries if x.get('package')==name or entry in x['entryId'])
   detail='/dsh-go/v1/plugin-config/'+urllib.parse.quote(config_row['entryId'],safe='')
   view=request(detail);(root/'config.json').write_text(json.dumps(view,indent=2))
   check('internal plugin configuration is readable',view['value']['message']=='before')
   changed=request(detail,{'revision':view['revision'],'ops':[{'op':'set','path':['message'],'value':'after'},{'op':'set','path':['enabled'],'value':True}]})
   check('internal feature switch and settings can be saved',changed['value']['enabled'] and changed['value']['message']=='after')
   answer=rpc('pluginManager/setBundleEnabled',{'name':name,'enabled':False});(root/'disable.json').write_text(json.dumps(answer,indent=2))
   check('bundle can be disabled',answer.get('application')!='failed' and not answer.get('error'))
   rows=request('/dsh-go/v1/plugin-config')['entries'];(root/'entries.json').write_text(json.dumps(rows,indent=2))
  finally:
   p.terminate()
   try:p.wait(timeout=5)
   except subprocess.TimeoutExpired:p.kill();p.wait()
   safe=re.sub(r'token=[A-Za-z0-9_-]+','token=<redacted>',log.read_text());(root/('host-'+str(cycle)+'.log')).write_text(safe);log.unlink()
   (root/'tests.json').write_text(json.dumps(checks,ensure_ascii=False,indent=2))
