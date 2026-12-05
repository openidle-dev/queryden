import { describe, expect, it } from "vitest";
import { autoSaveFileName } from "./autoSavePath";

describe("autoSaveFileName", () => {
  it("joins folder, database and the short tab id", () => {
    expect(autoSaveFileName("Prod", "shop", "1234567890abcdef")).toBe("Prod_shop_12345678.sql");
  });

  it("replaces characters Windows forbids in file names", () => {
    expect(autoSaveFileName('LOCAL: dev\\box', 'a/b*c?"d<e>|f', "abcdefgh")).toBe("LOCAL__dev_box_a_b_c__d_e__f_abcdefgh.sql");
  });

  it("falls back when the connection or database is unknown", () => {
    expect(autoSaveFileName(undefined, undefined, "abcdefgh")).toBe("unknown_none_abcdefgh.sql");
  });
});
