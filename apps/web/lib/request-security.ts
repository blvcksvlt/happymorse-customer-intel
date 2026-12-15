export class RequestBodyTooLarge extends Error {
  constructor() {
    super("Request body is too large");
  }
}

export async function readLimitedText(request: Request, maximumBytes = 1_048_576) {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maximumBytes) throw new RequestBodyTooLarge();
  if (!request.body) return "";

  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let value = "";
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    size += part.value.byteLength;
    if (size > maximumBytes) {
      await reader.cancel();
      throw new RequestBodyTooLarge();
    }
    value += decoder.decode(part.value, { stream: true });
  }
  return value + decoder.decode();
}
