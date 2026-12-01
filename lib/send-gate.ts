export type SendGate = {
  tryAcquire: () => boolean;
  release: () => void;
};

export function createSendGate(): SendGate {
  let locked = false;
  return {
    tryAcquire: () => {
      if (locked) return false;
      locked = true;
      return true;
    },
    release: () => {
      locked = false;
    },
  };
}
