/** D1's atomic batch semantics, exercised against SQLite with real foreign keys. */
export function sqliteD1(db,{beforeBatch}={}){
 function execute(sql,params){const q=db.prepare(sql);return q.columns().length?{results:q.all(...params),meta:{changes:0}}:{results:[],meta:{changes:q.run(...params).changes}};}
 return{prepare(sql){return{bind(...params){return{sql,params,async first(){return db.prepare(sql).get(...params)||null},async all(){return{results:db.prepare(sql).all(...params)}},async run(){return execute(sql,params)}}}}},async batch(statements){beforeBatch?.(statements);db.exec('BEGIN');try{const result=statements.map(s=>execute(s.sql,s.params));db.exec('COMMIT');return result;}catch(error){db.exec('ROLLBACK');throw error;}}};
}
