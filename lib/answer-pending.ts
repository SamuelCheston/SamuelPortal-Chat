function questionKind(question: string) {
  if (/区别|差别|对比|比较一下|异同|哪个好|怎么选|\b(compare|comparison|differences?|differ|versus|vs)\b/i.test(question)) return "compare";
  if (/报错|故障|失败|崩溃|连不上|打不开|\b(error|crash(?:es)?|fails?|failed|troubleshoot)\b/i.test(question)) return "diagnose";
  if (/为什么|为啥|原因|为何|\bwhy\b/i.test(question)) return "why";
  if (/怎么做|怎么用|如何|步骤|教程|\bhow (?:to|do I|can I)\b/i.test(question)) return "steps";
  if (/最初|起源|历史|演变|发展历程|\b(history|origins?|evolve[ds]?)\b/i.test(question)) return "history";
  return "general";
}

export function pendingCopy(question: string, turn: number) {
  const variant = turn % 3;
  return { initial: `${questionKind(question)}${variant}`, followUp: `waiting${variant}` };
}
