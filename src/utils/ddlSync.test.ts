import { describe, expect, it } from "vitest";
import { ddlSyncScope } from "./ddlSync";

const pg = (sql: string) => ddlSyncScope(sql, { mysqlLike: false });
const my = (sql: string) => ddlSyncScope(sql, { mysqlLike: true });

describe("ddlSyncScope", () => {
  it("flags database create / drop / rename", () => {
    expect(pg("CREATE DATABASE shop")).toEqual({ databases: true, schema: false });
    expect(pg("drop database if exists shop;")).toEqual({ databases: true, schema: false });
    expect(pg("ALTER DATABASE shop RENAME TO store")).toEqual({ databases: true, schema: false });
    expect(pg("ALTER DATABASE shop SET timezone = 'UTC'")).toEqual({ databases: false, schema: false });
  });

  it("treats CREATE SCHEMA as a database on MySQL and as a tree object on PostgreSQL", () => {
    expect(my("CREATE SCHEMA shop")).toEqual({ databases: true, schema: false });
    expect(pg("CREATE SCHEMA billing")).toEqual({ databases: false, schema: true });
  });

  it("flags table / view / function DDL for the explorer tree", () => {
    for (const sql of [
      "CREATE TABLE t (id int)",
      "create or replace view v as select 1",
      "ALTER TABLE t ADD COLUMN x text",
      "DROP INDEX idx",
      "CREATE FUNCTION f() RETURNS int AS $$ SELECT 1 $$ LANGUAGE sql",
      "RENAME TABLE a TO b",
    ]) {
      expect(pg(sql).schema, sql).toBe(true);
    }
  });

  it("ignores DML, queries, role DDL, and DDL words inside comments or strings", () => {
    for (const sql of [
      "SELECT 'CREATE DATABASE x'",
      "-- CREATE DATABASE x\nSELECT 1",
      "/* DROP TABLE t */ UPDATE t SET a = 1",
      "INSERT INTO log (msg) VALUES ('drop database prod')",
      "WITH x AS (SELECT 1) SELECT * FROM x",
      "CREATE ROLE app LOGIN",
      "DROP USER bob",
    ]) {
      expect(pg(sql), sql).toEqual({ databases: false, schema: false });
    }
  });

  it("combines scopes across a multi-statement script", () => {
    expect(pg("CREATE DATABASE a;\nCREATE TABLE t (id int);\nSELECT 1;")).toEqual({ databases: true, schema: true });
  });

  it("honours MySQL # comments", () => {
    expect(my("# CREATE DATABASE x\nSELECT 1")).toEqual({ databases: false, schema: false });
  });
});
