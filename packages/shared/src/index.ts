export { getEmbedding, getEmbeddings } from "./embed-client";
export { createDatabase, EMBEDDING_DIMS } from "./database";
export type { EmbedResponse, KnowledgeType } from "./types";
export { THEME_CSS } from "./theme";
export {
  initSettingsTable,
  getOrCreateHmacSecret,
  initUsersTable,
  userCount,
  createUser,
  verifyUser,
  signCookie,
  verifyCookie,
  makeSessionPayload,
  getSessionCookie,
  sessionCookieHeader,
  clearCookieHeader,
  checkSession,
  loginPage,
  setupPage,
  initApiKeysTable,
  createApiKey,
  listApiKeys,
  deleteApiKey,
  validateApiKeyFromDb,
  adminPage,
} from "./web-auth";
