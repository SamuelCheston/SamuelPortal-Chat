export type ServerModelTarget = {
  apiKey: string;
  baseUrl: string;
  model: string;
  configured: boolean;
};

export function getChatModelTarget(): ServerModelTarget;
export function getResearchModelTarget(): ServerModelTarget;
