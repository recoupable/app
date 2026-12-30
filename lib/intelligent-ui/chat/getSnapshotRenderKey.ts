import type { UIMessage } from "ai";
import type { ChatSnapshotBinding } from "./createSnapshotConsumer";

/**
 * Identify what the snapshot ledger currently shows for a message.
 *
 * The ledger is mutable: accepting, evicting or rebinding a snapshot changes
 * what a message draws without replacing the message object. A memoised message
 * compares this key so it still follows those changes.
 *
 * @param message - The chat message.
 * @param binding - The chat's live snapshot binding, if the feature is on.
 * @returns A key that changes with the visible snapshots, or `undefined` when
 *   the message has none.
 */
export function getSnapshotRenderKey(
  message: UIMessage,
  binding: ChatSnapshotBinding | undefined,
): string | undefined {
  if (!binding || message.role !== "assistant") return undefined;
  const { consumer, scopeKey } = binding;
  const visible = (message.parts ?? []).flatMap((part) => {
    if (
      part.type !== "data-intelligent-ui-snapshot" ||
      !("id" in part) ||
      typeof part.id !== "string"
    )
      return [];
    const surface = consumer.getSnapshot(message.id, part.id, scopeKey);
    return [
      surface
        ? [surface.id, surface.revision]
        : (consumer.getFallback(message.id, part, scopeKey) ?? null),
    ];
  });
  return visible.length
    ? JSON.stringify([consumer.getStateScope(scopeKey), visible])
    : undefined;
}
