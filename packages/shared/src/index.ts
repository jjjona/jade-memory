export { getEmbedding, getEmbeddings } from "./embed-client";
export { validateAuth, unauthorizedResponse } from "./auth";
export { createDatabase, EMBEDDING_DIMS } from "./database";
export type { EmbedResponse, KnowledgeType } from "./types";
export { THEME_CSS } from "./theme";
export {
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
