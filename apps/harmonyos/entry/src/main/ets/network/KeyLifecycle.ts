export interface StorageKeyOperations {
 exists():Promise<boolean>;
 create():Promise<void>;
 hasEncryptedState():Promise<boolean>;
}
function errorCode(error:Object):number{return Number((error as {code?:number|string})?.code);}
/** HUKS creation is never used as an existence check: an implementation may replace an existing alias. */
export async function ensureStorageKey(operations:StorageKeyOperations):Promise<void>{
 let exists=false;
 try{exists=await operations.exists();}
 catch(error){if(errorCode(error)!==12000011)throw error;}
 if(exists)return;
 if(await operations.hasEncryptedState()){
  throw new Error('加密密钥不可用，但手机仍有已保存的配对或消息。为保护现有数据，未创建替代密钥。');
 }
 try{await operations.create();}
 catch(error){
  if(errorCode(error)!==12000017)throw error;
  if(!await operations.exists())throw new Error('密钥创建未能确认，已停止初始化。');
 }
}
export function storageFailure(stage:string,error:Object):Error {
 const code=errorCode(error);
 return new Error('安全存储'+stage+'失败'+(Number.isFinite(code)?'（错误码 '+code+'）':'')+'。现有数据未清除。');
}
