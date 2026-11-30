export type FlowOrigin = "studio" | "agent-draft";

export type FlowStatus = "active" | "paused" | "draft" | "archived";

export type FlowLink = {
  id: string;
  slug: string;
  label: string | null;
  destinationUrl: string;
  clicks: number;
};

export type Flow = {
  id: string;
  workspaceId: string;
  name: string;
  keywords: string[];
  dmMessage: string;
  linkButtonLabel: string | null;
  trackedDestinationUrl: string | null;
  secondaryDestinationUrl: string | null;
  secondaryButtonLabel: string | null;
  isActive: boolean;
  status: FlowStatus;
  origin: FlowOrigin;
  archivedAt: string | null;
  postId: string | null;
  postUrl: string | null;
  matchAnyPost: boolean;
  pendingNextReel: boolean;
  matchAnyWord: boolean;
  dmTriggerEnabled: boolean;
  wholeWordMatch: boolean;
  instagramAccount: { id: string; username: string } | null;
  trackedLinks: FlowLink[];
  stats: { dms: number; clicks: number };
  createdAt: string;
  updatedAt: string;
};

export type WorkspaceView = {
  id: string;
  name: string;
  tenantKey: string;
  killSwitch: boolean;
  instagramAccounts: { id: string; username: string }[];
  flowCount: number;
  activeFlowCount: number;
  singleTenant: boolean;
  allowedIgUsername: string | null;
};
