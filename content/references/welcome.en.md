---
title: Privacy and conversation history
publishedAt: 2026-11-30
summary: Conversation history stays in the visitor's browser; questions go to the model service, and custom API settings are only relayed per request, never persisted on the server.
tags: privacy, conversation history, browser, API settings
lang: en
---

## Privacy and conversation history

Conversation history stays only in the visitor's own browser and can be exported or cleared in one click; each browser stores its own copy independently. New questions and the necessary context are sent to the server and passed to the configured model service to generate an answer; when local evidence is insufficient, the server may also fetch public documentation links from a maintained list on demand. You can also save your own OpenAI-compatible API settings in the browser: these settings are relayed through the server with each question, but the server does not persist or log the API key; when a custom endpoint is configured without a key, the server key is not used. Do not enter sensitive information such as passwords, identity numbers or contact details.
