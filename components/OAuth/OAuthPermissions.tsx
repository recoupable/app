import {
  ChevronDown,
  Coins,
  Eye,
  PencilLine,
  Send,
  ShieldAlert,
} from "lucide-react";
import type { ConsentMetadata } from "@/lib/oauth/createConsentClient";

const toolAccess = [
  { icon: Eye, text: "View your Recoup data" },
  { icon: PencilLine, text: "Create, edit, and delete data" },
  { icon: Send, text: "Send messages and publish content" },
  { icon: Coins, text: "Spend Recoup credits on paid generation tools" },
];

export default function OAuthPermissions({
  metadata,
}: {
  metadata: ConsentMetadata;
}) {
  const full = metadata.permissions.some(({ scope }) => scope === "mcp:tools");
  const rows = metadata.permissions.flatMap(({ scope, description }) => {
    if (scope === "mcp:tools") return toolAccess;
    if (scope === "mcp:read")
      return [
        {
          icon: Eye,
          text: "View artist profiles, social profiles, and your chat list",
        },
      ];
    if (scope === "mcp:write")
      return [{ icon: PencilLine, text: "Create and edit artist profiles" }];
    return [{ icon: Eye, text: description }];
  });
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-sm font-semibold">What you’re allowing</h2>
        <p className="mt-1 text-[13px] leading-5 text-muted-foreground">
          {full
            ? "This covers your personal workspace and every organization workspace you can access."
            : "Personal account only. Your organization workspaces are not included."}
        </p>
      </div>
      <ul className="space-y-3 text-sm leading-5">
        {rows.map(({ icon: Icon, text }, index) => (
          <li key={index} className="flex items-start gap-3">
            <Icon
              aria-hidden="true"
              className="mt-px size-[18px] shrink-0 text-brand-link"
              strokeWidth={1.75}
            />
            <span>{text}</span>
          </li>
        ))}
      </ul>
      <div className="border-y border-border text-[13px] leading-5">
        <p className="pt-3 text-muted-foreground">
          {metadata.accessDurationDays === null
            ? "Access lasts until you disconnect in Connected agents."
            : "Access lasts 30 days. Disconnect anytime in Connected agents."}
        </p>
        <details className="group">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-md font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
            <ShieldAlert
              aria-hidden="true"
              className="size-4 text-amber-700 dark:text-amber-400"
            />
            Unverified app
            <ChevronDown
              aria-hidden="true"
              className="ml-auto size-4 text-muted-foreground motion-safe:transition-transform group-open:rotate-180"
            />
          </summary>
          <div className="space-y-2 pb-4 text-muted-foreground">
            <p>
              Recoup hasn’t verified this app’s identity. Only continue if you
              recognize the app and started this connection.
            </p>
            {full && (
              <p>
                Private chats and tasks stay tied to your account. The app can’t
                export your credentials.
              </p>
            )}
            <p className="break-all">Client ID: {metadata.clientId}</p>
          </div>
        </details>
      </div>
    </div>
  );
}
