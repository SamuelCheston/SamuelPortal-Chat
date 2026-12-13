import { CHAT_STORAGE_KEY, loadChatHistory, parseChatHistory, saveChatHistory, type ChatHistory } from "@/lib/chat-storage";
import { isPyBotExperiment } from "@/lib/pybot-experiment";

const DATABASE_MARKER = `${CHAT_STORAGE_KEY}:indexed`;
const STORE = "history";
let database: Promise<IDBDatabase> | undefined;

function openHistory() {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("samuel-portal-chat", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  return database;
}

export async function readBrowserChatHistory(storage: Storage) {
  if (storage.getItem(DATABASE_MARKER) !== "1") return loadChatHistory(storage);
  const db = await openHistory();
  const saved = await new Promise<unknown>((resolve, reject) => {
    const request = db.transaction(STORE).objectStore(STORE).get(CHAT_STORAGE_KEY);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return saved ? parseChatHistory(saved) : loadChatHistory(storage);
}

export async function writeBrowserChatHistory(storage: Storage, history: ChatHistory) {
  if (storage.getItem(DATABASE_MARKER) !== "1" &&
      !history.conversations.some((conversation) => conversation.messages.some(isPyBotExperiment))) {
    return saveChatHistory(storage, history);
  }
  const db = await openHistory();
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(STORE, "readwrite");
    transaction.objectStore(STORE).put({ version: 2, ...history }, CHAT_STORAGE_KEY);
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
  storage.setItem(DATABASE_MARKER, "1");
  storage.removeItem(CHAT_STORAGE_KEY);
  return true;
}

export async function removeBrowserChatHistory(storage: Storage) {
  if (storage.getItem(DATABASE_MARKER) === "1") {
    const db = await openHistory();
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE, "readwrite");
      transaction.objectStore(STORE).delete(CHAT_STORAGE_KEY);
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
    storage.removeItem(DATABASE_MARKER);
  }
  storage.removeItem(CHAT_STORAGE_KEY);
}
