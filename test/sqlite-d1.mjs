// Use SQLite's actual statement and transaction semantics in Worker unit tests.
export function sqliteD1(db) {
  function prepare(sql, args = []) {
    const stmt = db.prepare(sql);
    return {
      bind: (...values) => prepare(sql, values.map(v=>v instanceof ArrayBuffer ? new Uint8Array(v) : v)),
      first: () => stmt.get(...args) || null,
      all: () => ({results:stmt.all(...args),meta:{changes:db.prepare("SELECT changes() AS n").get().n}}),
      run: async () => ({meta:stmt.run(...args)}),
    };
  }
  return {prepare, batch(statements) {
    db.exec("BEGIN");
    try {
      const rows = statements.map(stmt => stmt.all());
      db.exec("COMMIT");
      return rows;
    } catch (error) { db.exec("ROLLBACK"); throw error; }
  }};
}
