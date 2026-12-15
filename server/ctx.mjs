// Contexte de requête : nonce CSP propre à chaque réponse (AsyncLocalStorage).
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";

export const als = new AsyncLocalStorage();
export const newStore = () => ({ nonce: randomBytes(16).toString("base64") });
export const nonce = () => als.getStore()?.nonce || "";
