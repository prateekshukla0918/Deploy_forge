const http=require('node:http')
const {createHash}=require('node:crypto')
const version='Version 1'
// Only the local operator fixture enables these controls. There is no HTTP control route.
const fs=require('node:fs')
const {Worker,isMainThread,workerData}=require('node:worker_threads')
const flag='/tmp/deployforge-lab.json'
const lab=process.env.FORGE_LAB==='disposable'
if(lab && process.argv[2]==='fault'){
 const kind=process.argv[3], seconds=Number(process.argv[4])
 if(kind==='clear') fs.rmSync(flag,{force:true})
 else {
  if(!['cpu','memory','latency','unhealthy'].includes(kind)||!Number.isInteger(seconds)||seconds<8||seconds>20) process.exit(2)
  fs.writeFileSync(flag,JSON.stringify({kind,end:Date.now()+seconds*1000}))
 }
 process.exit(0)
}
if(!isMainThread){
 const {kind,end}=workerData
 if(kind==='cpu'){
  while(Date.now()<end) { /* limited by Docker CPU quota */ }
 } else if(kind==='memory'){
  const bytes=Buffer.alloc(32*1024*1024,7)
  setTimeout(()=>bytes.fill(0),Math.max(0,end-Date.now()))
 }
 return
}
let fault='',load,sequence=0
if(lab) setInterval(()=>{
 let next
 try {next=JSON.parse(fs.readFileSync(flag,'utf8'))}catch{}
 const kind=next && next.end>Date.now() && next.end<=Date.now()+20000 ? next.kind : ''
 if(kind===fault)return
 load?.terminate()
 load=null
 fault=kind
 sequence=0
 if(kind==='cpu'||kind==='memory')load=new Worker(__filename,{workerData:next})
 console.log('Lab '+(kind||'cleared'))
},100).unref()
let promoted,allocation
const server=http.createServer((req,res)=>{
 if(req.headers['x-forwarded-proto']&&!promoted)promoted=Date.now()
 if(fault==='latency'&&req.url==='/'){
  if(++sequence%4===0)res.statusCode=503
  return setTimeout(()=>res.end(version),220)
 }
 const failing=fault==='unhealthy'||version==='Version 3'||(version==='Version 4'&&promoted&&Date.now()-promoted>=2500)
 if(failing)res.statusCode=503
 if(process.env.FORGE_TEST_LOAD==='enabled'){
  if(req.url==='/work'&&!allocation){
   allocation=Buffer.alloc(24*1024*1024,7)
   setTimeout(()=>{allocation=null},12000).unref()
   return res.end('Allocated bounded demo buffer')
  }
  if(req.url==='/sample'||req.url==='/sample-error'){
   if(req.url==='/sample-error')res.statusCode=503
   return setTimeout(()=>res.end(version),40)
  }
 }
 if(req.url==='/health')return res.end(failing?'Unavailable':'OK')
 if(req.url!=='/')res.statusCode=404
 res.end('DeployForge demo • '+version)
})
server.on('upgrade',(req,socket)=>{
 const key=req.headers['sec-websocket-key']
 if(!key)return socket.destroy()
 const accept=createHash('sha1').update(key+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
 socket.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: '+accept+'\r\n\r\n')
 socket.end(Buffer.concat([Buffer.from([129,version.length]),Buffer.from(version)]))
})
server.listen(8080,'0.0.0.0',()=>console.log('Demo listening on 8080'))
