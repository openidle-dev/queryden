import { splitStatements } from "./splitStatements";
import { stripSqlToCode } from "./sqlDialect";

/** What a script's DDL changed, so the UI can re-read it (DataGrip's auto-sync). */
export interface DdlSyncScope {
  databases: boolean;
  schema: boolean;
}

const DATABASE_DDL = /^(?:CREATE|DROP)\s+DATABASE\b|^ALTER\s+DATABASE\b.*\bRENAME\b/;
const MYSQL_SCHEMA_DDL = /^(?:CREATE|DROP)\s+SCHEMA\b/;
const SERVER_LEVEL_DDL = /^(?:CREATE|ALTER|DROP)\s+(?:ROLE|USER|GROUP|TABLESPACE|DATABASE)\b/;
const OBJECT_DDL = /^(?:CREATE|ALTER|DROP)\b|^RENAME\s+TABLE\b|^IMPORT\s+FOREIGN\s+SCHEMA\b/;

export function ddlSyncScope(sql: string, opts: { mysqlLike: boolean }): DdlSyncScope {
  const scope: DdlSyncScope = { databases: false, schema: false };
  for (const statement of splitStatements(sql, { hashComments: opts.mysqlLike })) {
    const code = stripSqlToCode(statement.text, { hashComments: opts.mysqlLike }).replace(/\s+/g, " ").trim().toUpperCase();
    if (DATABASE_DDL.test(code) || (opts.mysqlLike && MYSQL_SCHEMA_DDL.test(code))) {
      scope.databases = true;
    } else if (!SERVER_LEVEL_DDL.test(code) && OBJECT_DDL.test(code)) {
      scope.schema = true;
    }
  }
  return scope;
}
