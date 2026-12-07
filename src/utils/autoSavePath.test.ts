import { describe, expect, it } from "vitest";
import { AUTO_SAVE_DIR_PICKER, autoSaveErrorMessage, autoSaveFileName } from "./autoSavePath";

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

describe("AUTO_SAVE_DIR_PICKER", () => {
  it("grants the picked folder recursively so writes outside $HOME are allowed", () => {
    expect(AUTO_SAVE_DIR_PICKER).toMatchObject({ directory: true, multiple: false, recursive: true });
  });
});

describe("autoSaveErrorMessage", () => {
  it("tells the user to re-pick the folder on a scope error", () => {
    expect(autoSaveErrorMessage("forbidden path: C:\\goodx\\dbscripts")).toMatch(/Choose it again with Browse/);
  });

  it("passes other errors through", () => {
    expect(autoSaveErrorMessage("boom")).toBe("Could not open the file manager: boom");
  });
});
