import { describe, expect, it } from "vitest";
import {
  ANSWER_MODEL_KEY,
  loadAnswerModel,
  parseModelCatalog,
  resolveAnswerModel,
  saveAnswerModel,
} from "@/lib/model-selection";

class MemoryStorage implements Storage {
  private values = new Map<string, string>();
  get length() { return this.values.size; }
  clear() { this.values.clear(); }
  getItem(key: string) { return this.values.get(key) ?? null; }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  removeItem(key: string) { this.values.delete(key); }
  setItem(key: string, value: string) { this.values.set(key, value); }
}

describe("model catalog", () => {
  it("keeps the published list and trims unusable entries", () => {
    expect(parseModelCatalog({
      selectable: true, defaultModel: "site",
      models: ["alpha", "  ", " beta ", "alpha", 7, "x".repeat(201)],
    })).toEqual({ selectable: true, defaultModel: "site", models: ["alpha", "beta"] });
  });

  it("closes selection when the list is empty or malformed", () => {
    expect(parseModelCatalog({ selectable: true, defaultModel: "site", models: [] })?.selectable).toBe(false);
    expect(parseModelCatalog({ selectable: false, models: ["alpha"] })?.selectable).toBe(false);
    expect(parseModelCatalog({ selectable: "yes", models: ["alpha"] })).toBeNull();
    expect(parseModelCatalog(null)).toBeNull();
    expect(parseModelCatalog(["alpha"])).toBeNull();
  });
});

describe("answer model selection", () => {
  const catalog = parseModelCatalog({ selectable: true, defaultModel: "site", models: ["site", "alpha"] });

  it("only keeps a stored model that the site still publishes", () => {
    expect(resolveAnswerModel(catalog, "alpha")).toBe("alpha");
    expect(resolveAnswerModel(catalog, "retired")).toBe("");
    expect(resolveAnswerModel(parseModelCatalog({ selectable: false, models: [] }), "alpha")).toBe("");
    expect(resolveAnswerModel(null, "alpha")).toBe("");
  });

  it("round-trips the selection and falls back when storage fails", () => {
    const storage = new MemoryStorage();
    saveAnswerModel(storage, "alpha");
    expect(loadAnswerModel(storage)).toBe("alpha");
    saveAnswerModel(storage, "");
    expect(storage.getItem(ANSWER_MODEL_KEY)).toBeNull();

    const broken = {
      getItem() { throw new Error("blocked"); },
      setItem() { throw new Error("blocked"); },
      removeItem() { throw new Error("blocked"); },
    } as unknown as Storage;
    expect(loadAnswerModel(broken)).toBe("");
    expect(() => saveAnswerModel(broken, "alpha")).not.toThrow();
  });
});
