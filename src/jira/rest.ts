type ForgeResponse = {
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
  text: () => Promise<string>;
};

export const jsonOrThrow = async (res: ForgeResponse, label: string): Promise<unknown> => {
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`${label} failed (${res.status}): ${text.slice(0, 180)}`);
  }
  return res.json();
};

export const siteOriginFromSelf = (selfUrl?: string): string | undefined => {
  if (!selfUrl) return undefined;
  try {
    return new URL(selfUrl).origin;
  } catch {
    return undefined;
  }
};

export function toAdfParagraph(text: string) {
  return {
    type: "paragraph",
    content: [{ type: "text", text }],
  };
}
