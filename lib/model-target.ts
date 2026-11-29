import "server-only";

import { lookup } from "node:dns/promises";
import { InvalidModelConfigError, isPrivateAddress, isPrivateHostname } from "@/lib/model-config";

export async function assertPublicModelTarget(value: string): Promise<void> {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new InvalidModelConfigError();
  }
  if (url.protocol !== "https:" || url.username || url.password || isPrivateHostname(url.hostname)) {
    throw new InvalidModelConfigError();
  }
  try {
    const addresses = await lookup(url.hostname, { all: true, verbatim: true });
    if (addresses.length === 0 || addresses.some(({ address }) => isPrivateAddress(address))) {
      throw new InvalidModelConfigError();
    }
  } catch (error) {
    if (error instanceof InvalidModelConfigError) throw error;
    throw new InvalidModelConfigError();
  }
}

export function createGuardedModelFetch(): typeof fetch {
  return async (input, init) => {
    const target = input instanceof Request ? input.url : String(input);
    await assertPublicModelTarget(target);
    return fetch(input, { ...init, redirect: "error" });
  };
}
