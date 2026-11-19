import {DurableObject,WorkerEntrypoint} from 'cloudflare:workers';
import {createAuthState} from './auth-state.js';
export class AuthState extends DurableObject{
 constructor(ctx,env){super(ctx,env);ctx.blockConcurrencyWhile(async()=>{this.store=createAuthState(ctx.storage.sql);});}
 reserveAttempt(value){return this.store.reserveAttempt(value);}
 createSession(value,time){return this.store.createSession(value,time);}
 getSession(hash,time){return this.store.getSession(hash,time);}
 revokeSession(hash,expiresAt){return this.store.revokeSession(hash,expiresAt);}
}
export class AuthService extends WorkerEntrypoint{
 sessions(hash){if(typeof hash!=='string'||!/^[a-f0-9]{64}$/.test(hash))throw new Error('Invalid session hash');return this.env.AUTH_STATE.getByName('sessions:'+hash[0]);}
 reserveAttempt(value){if(!value||typeof value.key!=='string'||value.key.length>250)throw new Error('Invalid attempt');return this.env.AUTH_STATE.getByName('rate:'+value.key).reserveAttempt(value);}
 createSession(value,time){return this.sessions(value.token_hash).createSession(value,time);}
 getSession(hash,time){return this.sessions(hash).getSession(hash,time);}
 revokeSession(hash,expiresAt){return this.sessions(hash).revokeSession(hash,expiresAt);}
}
// This service has no public authentication API. Only a named service binding can call its RPC methods.
export default{fetch(){return new Response('Not found',{status:404});}};
