import "server-only";

import { KeywordTable } from "@llamaindex/core/data-structs";
import { Settings } from "@llamaindex/core/global";
import { MockLLM } from "@llamaindex/core/llms/mock";
import { MarkdownNodeParser } from "@llamaindex/core/node-parser";
import { Document, MetadataMode, type BaseNode } from "@llamaindex/core/schema";
import { SimpleIndexStore } from "@llamaindex/core/storage/index-store";
import { SimpleDocumentStore } from "llamaindex/storage";
import {
  KeywordTableIndex,
  KeywordTableRetrieverMode,
  simpleExtractKeywords,
} from "llamaindex/indices";
import { referenceContentQuality } from "@/lib/references";
import { tokenize } from "@/lib/text";
import type { ReferenceChunk } from "@/lib/types";

let configured = false;

function configureLlamaIndex(): void {
  if (configured) return;
  Settings.llm = new MockLLM();
  configured = true;
}

type MarkdownDocument = {
  id: string;
  title: string;
  url: string;
  content: string;
  keywords: string;
};

function referenceChunk(node: BaseNode, document: MarkdownDocument, index: number): ReferenceChunk {
  const locator = Object.entries(node.metadata)
    .filter(([key]) => /^Header_\d+$/.test(key))
    .sort(([left], [right]) => Number(left.slice(7)) - Number(right.slice(7)))
    .map(([, value]) => String(value))
    .at(-1) || document.title;
  const chunk = {
    id: `${document.id}-${index + 1}`,
    documentId: document.id,
    title: document.title,
    url: document.url,
    locator,
    content: node.getContent(MetadataMode.NONE).trim(),
    keywords: document.keywords,
  };
  return {
    ...chunk,
    tokens: tokenize(`${chunk.title} ${chunk.locator} ${chunk.keywords} ${chunk.content}`),
  };
}

export async function chunkMarkdownDocuments(documents: MarkdownDocument[]): Promise<ReferenceChunk[]> {
  if (documents.length === 0) return [];
  configureLlamaIndex();
  const parser = new MarkdownNodeParser();
  const chunks = await Promise.all(documents.map(async (document) => {
    const parsed = await parser.getNodesFromDocuments([
      new Document({
        id_: document.id,
        text: document.content,
        metadata: {
          title: document.title,
          url: document.url,
          keywords: document.keywords,
        },
      }),
    ]);
    return parsed.map((node, index) => referenceChunk(node, document, index));
  }));
  return chunks.flat();
}

export async function rankWithLlamaIndex(query: string, chunks: ReferenceChunk[]): Promise<ReferenceChunk[]> {
  if (chunks.length === 0) return [];
  configureLlamaIndex();
  const nodes = chunks.map((chunk) => new Document({
    id_: chunk.id,
    text: `${chunk.title}\n${chunk.locator}\n${chunk.content}`,
    metadata: {
      chunkId: chunk.id,
      title: chunk.title,
      locator: chunk.locator,
      url: chunk.url,
      keywords: chunk.keywords,
    },
  }));
  const docStore = new SimpleDocumentStore();
  await docStore.addDocuments(nodes, true);
  const table = new KeywordTable();
  for (const node of nodes) {
    table.addNode([...simpleExtractKeywords(node.getContent(MetadataMode.LLM))], node.id_);
  }
  const index = await KeywordTableIndex.init({
    indexStruct: table,
    storageContext: {
      docStore,
      indexStore: new SimpleIndexStore(),
      vectorStores: {},
    },
  });
  const retriever = index.asRetriever({
    mode: KeywordTableRetrieverMode.SIMPLE,
    maxKeywordsPerQuery: 12,
    numChunksPerQuery: chunks.length,
  });
  const retrieved = await retriever.retrieve(query);
  const byId = new Map(chunks.map((chunk) => [chunk.id, chunk]));
  const selected: ReferenceChunk[] = [];
  const seen = new Set<string>();
  for (const result of retrieved) {
    const chunk = byId.get(String(result.node.metadata.chunkId));
    if (!chunk || seen.has(chunk.id)) continue;
    seen.add(chunk.id);
    selected.push(chunk);
  }
  const remaining = chunks
    .filter((chunk) => !seen.has(chunk.id))
    .sort((left, right) => referenceContentQuality(right) - referenceContentQuality(left));
  return [...selected, ...remaining];
}
