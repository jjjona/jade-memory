export function validateAuth(request: Request, key: string): boolean {
  const header = request.headers.get("Authorization");
  if (!header) return false;
  const token = header.replace(/^Bearer\s+/i, "");
  return token === key;
}

export function unauthorizedResponse(): Response {
  return new Response("Unauthorized", { status: 401 });
}
