import { expect, it } from "vitest";
import { pendingCopy } from "@/lib/answer-pending";
import en from "@/messages/en.json";
import zh from "@/messages/zh-CN.json";

it.each([
  ["compare", "两者有什么区别？", "Compare these projects"],
  ["diagnose", "为什么会报错？", "Why did it crash?"],
  ["why", "为啥要重写？", "Why rewrite it?"],
  ["steps", "如何安装？", "How do I get started?"],
  ["history", "项目的起源", "What is its history?"],
  ["general", "介绍一下你自己", "Tell me about yourself"],
])("rotates localized %s replies without repeating on consecutive turns", (kind, chinese, english) => {
  for (const question of [chinese, english]) {
    for (let turn = 0; turn < 4; turn++) {
      const copy = pendingCopy(question, turn);
      expect(copy.initial).toMatch(new RegExp(`^${kind}`));
      for (const key of ["initial", "followUp"] as const) {
        expect(copy[key]).not.toBe(pendingCopy(question, turn + 1)[key]);
        for (const locale of [en, zh]) expect(locale.Messages.pending).toHaveProperty(copy[key]);
      }
    }
  }
});
