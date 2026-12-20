const path=require('node:path'),fs=require('node:fs');
const root=path.resolve(__dirname,'..');
const esbuild=require(path.resolve(root,'../../ds-bot/node_modules/esbuild'));
const vendor=path.join(root,'vendor/ds-bot-link-v047');
const output=path.join(root,'.relay-test');fs.mkdirSync(output,{recursive:true});
const deps=process.env.DSBOT_LINK_NODE_MODULES||path.join(vendor,'node_modules');
const runtime=path.join(output,'node-runtime.mjs');
fs.writeFileSync(runtime,`import {webcrypto} from 'node:crypto';\nexport const nativeWebCrypto=webcrypto;\nexport const TextEncoder=globalThis.TextEncoder, TextDecoder=globalThis.TextDecoder, URL=globalThis.URL, URLSearchParams=globalThis.URLSearchParams, btoa=globalThis.btoa, atob=globalThis.atob, queueMicrotask=globalThis.queueMicrotask;\n`);
(async()=>{
 await esbuild.build({stdin:{contents:`export * from './entry/src/main/ets/relay/RelayConnection.ts';export * from './entry/src/main/ets/relay/RelayAppModel.ts';export * from './entry/src/main/ets/relay/Presentation.ts';export * from './entry/src/main/ets/network/KeyLifecycle.ts';export * from './entry/src/main/ets/relay/SettingsModel.ts';export * from './entry/src/main/ets/features/usage-model.ts';export * from './entry/src/main/ets/relay/LinkRecovery.ts';export * from './entry/src/main/ets/relay/RelaySelfTest.ts';export * from './entry/src/main/ets/relay/native-link.js';`,resolveDir:root,loader:'ts'},outfile:path.join(output,'phone.mjs'),bundle:true,format:'esm',platform:'node',target:'node22',plugins:[{name:'runtime-fixture',setup(build){build.onResolve({filter:/NativeRuntime(?:\.ts)?$/},()=>({path:runtime}));}}]});
 await esbuild.build({stdin:{contents:`export {startRelayServer} from './server/server.ts';export {HostLink,DeviceRegistry,generateKeyPair,deviceIdFor,randomToken,pairingUri} from './src/index.ts';export {WebSocket} from 'ws';`,resolveDir:vendor,loader:'ts'},outfile:path.join(output,'reference.cjs'),nodePaths:[deps],bundle:true,format:'cjs',platform:'node',target:'node22'});
 console.log('Prepared isolated native-protocol/official-host fixtures; no live host contacted.');
})().catch(error=>{console.error(error.message);process.exitCode=1;});
