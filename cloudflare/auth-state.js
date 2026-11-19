/** Strongly consistent session and rate-limit state, isolated from the classroom D1 quota. */
const validHash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const fail=()=>{throw new Error('Invalid authentication store request');};
export function createAuthState(sql){
 sql.exec('CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL,source TEXT NOT NULL,password_version INTEGER NOT NULL,expires_at INTEGER NOT NULL,revoked INTEGER NOT NULL DEFAULT 0); CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at); CREATE TABLE IF NOT EXISTS attempts(key TEXT PRIMARY KEY,count INTEGER NOT NULL,reset_at INTEGER NOT NULL);');
 return{
  reserveAttempt({key,time,limit,window}){
   if(typeof key!=='string'||key.length>250||![time,limit,window].every(Number.isSafeInteger)||limit<1||window<1)fail();
   const row=sql.exec('INSERT INTO attempts(key,count,reset_at) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN reset_at<=? THEN 1 ELSE count+1 END,reset_at=CASE WHEN reset_at<=? THEN excluded.reset_at ELSE reset_at END RETURNING count,reset_at',key,time+window,time,time).toArray()[0];return row.count>limit?row.reset_at-time:0;
  },
  createSession(session,time){
   if(!validHash(session.token_hash)||typeof session.user_id!=='string'||session.user_id.length>150||!['legacy','teacher'].includes(session.source)||!Number.isSafeInteger(session.password_version)||!Number.isSafeInteger(session.expires_at)||!Number.isSafeInteger(time)||session.expires_at<=time||session.expires_at>time+604800)fail();
   sql.exec('DELETE FROM sessions WHERE expires_at<=?',time);
   sql.exec('INSERT INTO sessions(token_hash,user_id,source,password_version,expires_at) VALUES(?,?,?,?,?)',session.token_hash,session.user_id,session.source,session.password_version,session.expires_at);return{ok:true};
  },
  getSession(hash,time){if(!validHash(hash)||!Number.isSafeInteger(time))fail();return sql.exec('SELECT user_id,source,password_version,expires_at,revoked FROM sessions WHERE token_hash=? AND expires_at>?',hash,time).toArray()[0]||null;},
  revokeSession(hash,expiresAt){if(!validHash(hash)||!Number.isSafeInteger(expiresAt))fail();sql.exec("INSERT INTO sessions(token_hash,user_id,source,password_version,expires_at,revoked) VALUES(?,'','legacy',0,?,1) ON CONFLICT(token_hash) DO UPDATE SET revoked=1",hash,expiresAt);return{ok:true};}
 };
}
