import { rcp } from '@kit.RemoteCommunicationKit';
import { webSocket } from '@kit.NetworkKit';
import { cryptoFramework } from '@kit.CryptoArchitectureKit';
import url from '@ohos.url';
import { HttpTransport, HttpRequestOptions, HttpResponse, SocketHandlers, SocketHandle } from './MobileClient';
import { validateServerUrl, validateTlsPin } from './Protocol';

class NativeResponse implements HttpResponse {
  status: number;
  ok: boolean;
  headers: Record<string, string> = {};
  constructor(private response: rcp.Response) {
    this.status=response.statusCode;this.ok=this.status>=200&&this.status<300;
  }
  async text():Promise<string>{return this.response.toString()??'';}
  async json():Promise<Object>{const result=this.response.toJSON();if(result===null)throw new Error('The host returned invalid JSON.');return result;}
  async blob():Promise<Object>{return this.response.body??new ArrayBuffer(0);}
}
function hex(data:Uint8Array):string{return Array.from(data).map(value=>value.toString(16).padStart(2,'0')).join('');}

/** System TLS for public HTTPS; explicit SPKI verification for pairing-QR local TLS. */
export class RcpTransport implements HttpTransport {
  readonly tlsPin:string|undefined;
  private session:rcp.Session;
  private origin:string|undefined;


  private closed=false;
  constructor(origin?:string,pin?:string){
    this.origin=origin?validateServerUrl(origin):undefined;
    this.tlsPin=pin?validateTlsPin(pin):undefined;
    const config:rcp.SessionConfiguration={requestConfiguration:{transfer:{autoRedirect:false,timeout:{connectMs:15000,transferMs:45000}}}};
    if(this.tlsPin){
      if(!this.origin)throw new Error('A pinned origin is required.');
      const expectedHost=new url.URL(this.origin).hostname.replace(/^\[|\]$/g,'');
      config.requestConfiguration!.security={remoteValidation:async(context:rcp.ValidationContext):Promise<boolean>=>{
        const chain = context['x509' + 'Certs'];
        if(this.closed||context.host.replace(/^\[|\]$/g,'')!==expectedHost||!chain.length||!context.pemCerts.length)return false;
        try{
          // cryptoFramework.PubKey.getEncoded() is the X.509 SubjectPublicKeyInfo DER encoding.
          const key=chain[0].getPublicKey().getEncoded();
          const md=cryptoFramework.createMd('SHA256');
          await md.update(key);
          const fingerprint='sha256:'+hex((await md.digest()).data);
          if(fingerprint!==this.tlsPin||this.closed)return false;
          return true;
        }catch{return false;}
      }};
    }
    this.session=rcp.createSession(config);
  }
  async fetch(address:string,options:HttpRequestOptions):Promise<HttpResponse>{
    if(this.closed||options.signal.aborted)throw new Error('The connection is closed or cancelled.');
    if(this.origin&&new url.URL(address).origin!==this.origin)throw new Error('The request belongs to another host.');
    const request=new rcp.Request(address,options.method,options.headers,options.body);
    request.configuration={transfer:{autoRedirect:false}};
    const abort=():void=>{this.session.cancel(request);};
    options.signal.addEventListener('abort',abort);
    try{const response=await this.session.fetch(request);if(options.signal.aborted)throw new Error('The request was cancelled.');return new NativeResponse(response);}
    finally{options.signal.removeEventListener('abort',abort);}
  }
  connectSocket(address:string,handlers:SocketHandlers):SocketHandle{
    if(this.closed)throw new Error('The connection is closed.');
    if(this.origin&&address!==this.origin.replace(/^http/,'ws')+'/mobile/v1/events')throw new Error('The stream belongs to another host.');
    if(this.tlsPin)throw new Error('Pinned WSS requires per-connection public-key verification. Use manual history refresh for this host.');
    return new NativeSocket(address,handlers);
  }
  close():void{
    if(this.closed)return;this.closed=true;this.session.close();
  }
}
class NativeSocket implements SocketHandle {
  private socket:webSocket.WebSocket=webSocket.createWebSocket();
  private closed=false;
  constructor(address:string,private handlers:SocketHandlers,caPath?:string){
    this.socket.on('open',(error,value)=>{if(!this.closed){if(error)this.handlers.onError();else this.handlers.onOpen();}});
    this.socket.on('message',(error,data)=>{if(!this.closed){if(error)this.handlers.onError();else if(typeof data==='string')this.handlers.onMessage(data);}});
    this.socket.on('error',()=>{if(!this.closed)this.handlers.onError();});
    this.socket.on('close',(error,result)=>{if(!this.closed){this.closed=true;this.handlers.onClose(result.code);}});
    const options:webSocket.WebSocketRequestOptions={};
    if(caPath)options.caPath=caPath;
    // Never set skipServerCertVerification; WSS must validate the exact verified trust anchor.
    this.socket.connect(address,options).catch(()=>{if(!this.closed)this.handlers.onError();});
  }
  send(text:string):void{this.socket.send(text).catch(()=>{if(!this.closed)this.handlers.onError();});}
  close():void{if(this.closed)return;this.closed=true;this.socket.close().catch(()=>{});this.handlers.onClose(1000);}
}
export function connectSocket(address:string,handlers:SocketHandlers):SocketHandle{return new NativeSocket(address,handlers);}

