/** Foreground recovery follows Android 0.4.7: immediate first recovery, then one retry every 2 seconds. */
export type RecoveryPhase='connecting'|'online'|'retrying'|'background'|'rejected';
export interface RecoveryClock { after(delayMs:number,action:()=>void):()=>void; }
export interface RecoveryHooks {
 canConnect():boolean;
 isConnected():boolean;
 connect():Promise<void>;
 disconnect():Promise<void>;
 canSuspend():boolean;
 probe():void;
 phase(phase:RecoveryPhase,code:string):void;
}
export const recoveryClock:RecoveryClock={after(delay,action){const timer=setTimeout(action,delay);return()=>clearTimeout(timer);}};
export function connectionErrorCode(error:Object):string {
 const code=(error as {code?:number|string})?.code;
 return typeof code==='string'||typeof code==='number'?String(code):'CONNECTION_FAILED';
}
export function requiresPairing(code:string):boolean {
 return ['NOT_PAIRED','PAIRING_REJECTED','PEER_IDENTITY_MISMATCH','INVALID_KEY','IDENTITY_MISMATCH','API_INCOMPATIBLE','ACCOUNT_AUTH_REQUIRED','ACCOUNT_AUTH_INVALID'].includes(code);
}
export class LinkRecovery {
 private foreground=true;
 private stopped=false;
 private blocked=false;
 private hadLink=false;
 private failures=0;
 private running:Promise<void>|undefined;
 private cancelRetry:(()=>void)|undefined;
 private cancelBackground:(()=>void)|undefined;
 private holds=0;
 private recoveryNeeded=false;
 private suspending=false;
 private resumeAllowed=true;
 constructor(private hooks:RecoveryHooks,private clock:RecoveryClock=recoveryClock){}
 private clearRetry():void{this.cancelRetry?.();this.cancelRetry=undefined;}
 private clearBackground():void{this.cancelBackground?.();this.cancelBackground=undefined;}
 hold():()=>void {
  this.holds++;this.clearRetry();let released=false;
  return()=>{
   if(released)return;released=true;this.holds--;
   if(this.holds===0&&this.recoveryNeeded&&!this.running&&!this.hooks.isConnected())this.schedule(this.hadLink&&this.failures===0?0:2000);
  };
 }
 markOnline():void {
  if(this.stopped)return;
  this.hadLink=true;this.failures=0;this.blocked=false;this.recoveryNeeded=false;this.clearRetry();
  this.hooks.phase(this.foreground?'online':'background','');
 }
 disconnected(code='TRANSPORT_CLOSED'):void {
  if(this.stopped)return;
  this.recoveryNeeded=true;
  if(requiresPairing(code)){this.blocked=true;this.clearRetry();this.hooks.phase('rejected',code);return;}
  if(!this.foreground){this.hooks.phase('background',code);return;}
  this.hooks.phase('retrying',code);
  if(!this.running)this.schedule(this.hadLink&&this.failures===0?0:2000);
 }
 private schedule(delay:number):void {
  if(this.stopped||!this.foreground||!this.resumeAllowed||this.blocked||this.holds>0)return;
  this.clearRetry();
  this.cancelRetry=this.clock.after(delay,()=>{this.cancelRetry=undefined;void this.connectNow();});
 }
 async connectNow(force=false):Promise<void>{
  if(this.stopped)return;
  if(force){this.blocked=false;this.failures=0;this.resumeAllowed=true;}
  this.recoveryNeeded=true;
  if(!this.foreground||!this.resumeAllowed||this.blocked||this.holds>0||this.suspending)return;
  if(this.running)return this.running;
  this.clearRetry();
  if(!this.hooks.canConnect()){this.schedule(2000);return;}
  const task=Promise.resolve().then(()=>this.perform());
  this.running=task;
  try{await task;}finally{
   if(this.running===task)this.running=undefined;
   // A hold or background transition may have suppressed perform()'s retry.
   if(this.recoveryNeeded&&!this.cancelRetry&&!this.hooks.isConnected())this.schedule(2000);
  }
 }
 private async perform():Promise<void>{
  if(this.stopped||!this.foreground||this.holds>0)return;
  this.hooks.phase('connecting','');
  try{
   await this.hooks.connect();
   if(this.stopped)return;
   if(!this.hooks.isConnected())throw Object.assign(new Error('The link closed while reconnecting.'),{code:'TRANSPORT_CLOSED'});
   this.markOnline();
  }catch(error){
   if(this.stopped)return;
   this.failures++;
   const code=connectionErrorCode(error);
   if(requiresPairing(code)){this.blocked=true;this.clearRetry();this.hooks.phase('rejected',code);}
   else if(this.foreground){this.hooks.phase('retrying',code);this.schedule(2000);}
   else this.hooks.phase('background',code);
  }
 }
 setForeground(active:boolean,resume=true):void {
  if(this.stopped)return;
  this.foreground=active;
  if(!active){
   this.clearRetry();
   if(!this.cancelBackground)this.cancelBackground=this.clock.after(4000,()=>{this.cancelBackground=undefined;void this.suspend();});
   return;
  }
  this.resumeAllowed=resume;
  this.clearBackground();this.failures=0;
  if(!resume)return;
  if(this.suspending){this.recoveryNeeded=true;return;}
  if(this.hooks.isConnected())this.hooks.probe();
  else{this.recoveryNeeded=true;if(this.holds===0&&!this.blocked)this.schedule(0);}
 }
 private async suspend():Promise<void>{
  if(this.stopped||this.foreground)return;
  if(this.holds>0||!this.hooks.canSuspend()){
   this.cancelBackground=this.clock.after(1000,()=>{this.cancelBackground=undefined;void this.suspend();});return;
  }
  this.suspending=true;
  try{await this.hooks.disconnect();}finally{
   this.suspending=false;
   if(!this.stopped){
    if(!this.foreground)this.hooks.phase('background','');
    else if(this.resumeAllowed&&!this.hooks.isConnected()){
     this.recoveryNeeded=true;if(!this.running)this.schedule(0);
    }
   }
  }
 }
 dispose():void{this.stopped=true;this.recoveryNeeded=false;this.clearRetry();this.clearBackground();}
}
