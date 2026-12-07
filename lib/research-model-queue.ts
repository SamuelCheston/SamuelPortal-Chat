// Bound the backlog during busy periods. Misses can be retried on later visits.
const MAX_BACKGROUND_TRANSLATIONS = 32;
const translations = new Map<string, () => Promise<void>>();
let interactiveTasks = 0;
let translating = false;

async function startNextTranslation(): Promise<void> {
  // Let running translations finish, but give foreground model calls priority.
  if (translating || interactiveTasks > 0) return;
  const next = translations.entries().next();
  if (next.done) return;

  const [key, translate] = next.value;
  translating = true;
  try {
    await translate();
  } finally {
    translations.delete(key);
    translating = false;
    void startNextTranslation();
  }
}

export async function runInteractiveResearch<T>(research: () => Promise<T>): Promise<T> {
  interactiveTasks += 1;
  try {
    return await research();
  } finally {
    interactiveTasks -= 1;
    void startNextTranslation();
  }
}

export function enqueueBackgroundTranslation(key: string, translate: () => Promise<void>): void {
  if (translations.has(key) || translations.size >= MAX_BACKGROUND_TRANSLATIONS) return;
  translations.set(key, translate);
  void startNextTranslation();
}

export function getPendingBackgroundTranslationCount(): number {
  return translations.size;
}
