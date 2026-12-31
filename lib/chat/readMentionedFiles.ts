import type { FileUIPart } from "ai";
import getMimeFromPath from "@/lib/files/getMimeFromPath";
import { getFileContents } from "@/lib/sandboxes/getFileContents";

/** Reads every mentioned file, or rejects: a message never gets only some. */
export async function readMentionedFiles({
  files,
  accessToken,
  accountId,
  signal,
}: {
  files: { path: string; mime_type?: string | null }[];
  accessToken: string;
  accountId: string | null;
  signal: AbortSignal;
}): Promise<{ attachments: FileUIPart[]; textContext: string }> {
  const results = await Promise.all(
    files.map(async (file) => ({
      path: file.path,
      mimeType: file.mime_type || getMimeFromPath(file.path),
      ...(await getFileContents(accessToken, file.path, { accountId, signal })),
    })),
  );
  const attachments: FileUIPart[] = [];
  const textBlocks: string[] = [];
  for (const { path, mimeType, content, imageUrl } of results) {
    if (
      imageUrl &&
      (mimeType === "application/pdf" || mimeType.startsWith("image/"))
    )
      attachments.push({ type: "file", url: imageUrl, mediaType: mimeType });
    else if (content) textBlocks.push(`[Mentioned File: ${path}]\n${content}`);
  }
  return { attachments, textContext: textBlocks.join("\n\n") };
}
