


























































































import { createElement } from "react";
import type { JSX } from "react";
import type {
  ClientContext,
  ClientSettingsScopeLike,
} from "./context.js";
import {
  LOCALE_NAMESPACE,
  SHELL_OVERLAY_SLOT,
  launcherOverlayRegistration,
  localeDictionary,
} from "./overlay.js";
import { createDispatcherShell, type ShellHosts } from "./shell.js";
import {
  bindCommandTransport,
  DISPATCHER_START_LINE,
  DISPATCHER_STOP_LINE,
  submitAccessResolve,
  tryPrefillSteer,
  type SteerPrefillOutcome,
} from "./actions.js";
import { createRosterStore, type RosterStore } from "./roster-store.js";
import { createToolviewComponent } from "./toolview-panel.js";
import {
  TOOLVIEW_TOOL_NAMES,
  TOOL_CALL_TOOLVIEW_SLOT,
  toolviewRegistration,
} from "./toolviews.js";
import {
  SETTINGS_PLUGIN_ITEM_SLOT,
  createSettingsCardStore,
  settingsCardRegistration,
  type SettingsCardStore,
} from "./settings-card-store.js";
import { createPluginSettingsCard } from "./settings-card.js";
import { createRosterPanel } from "./panel.js";
import {
  shellSeatHostsPanel,
  shellSeatPanelState,
} from "./shell-mount.js";
import {
  createDispatcherShellStore,
  type DispatcherShellStore,
} from "./shell-store.js";
import {
  bindShellSessionsFeed,
  type ShellFeedBinding,
} from "./shell-feed.js";
import {
  createConversationStore,
  type ConversationStore,
} from "./conversation-store.js";
import { bindConversationFeed, requestOlder } from "./conversation-feed.js";
import {
  createApprovalCardsStore,
  type ApprovalCardsStore,
} from "./approval-cards.js";
import {
  createApprovalRelayFeed,
  type ApprovalRelayFeed,
} from "./approval-feed.js";
import {
  createShellMirrorFeed,
  type ShellMirrorFeed,
} from "./shell-mirror-feed.js";
import type { ApprovalCardActions } from "./approval-pane.js";
import {
  createConversationPane,
  type ConversationSendOutcome,
} from "./conversation.js";
import {
  createOnboardingStore,
  writeOnboardingSeenRecord,
  type OnboardingStore,
} from "./onboarding.js";
import { createOnboardingPane } from "./onboarding-pane.js";
import { createFloatingWindowStore } from "./floating-window-store.js";
import {
  createLauncherChip,
  disposeWindowLayer,
} from "./floating-window.js";









































export const inject: readonly string[] = [
  "slots",
  "locale",
  "sessions",
  "remote",
  
  
  
  "remote.commands",
  "conversation",
];






export function apply(ctx: ClientContext): void {
  applyClientModule(
    ctx,
    createRosterStore(),
    createSettingsCardStore(),
  );
}
























export interface ClientModuleComposition {
  readonly approvalsFeed: ApprovalRelayFeed;
  
  readonly mirrorsFeed: ShellMirrorFeed;
  readonly mounts: readonly ShellPageMount[];
}















export function applyClientModule(
  ctx: ClientContext,
  store: RosterStore,
  card: SettingsCardStore = createSettingsCardStore(),
  onboarding: OnboardingStore = createOnboardingStore(),
): ClientModuleComposition {
  
  
  ctx.effect(
    () => ctx.locale.register(LOCALE_NAMESPACE, localeDictionary),
    "multitask-dispatcher: locale dictionaries",
  );

  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  const approvalFeed = createApprovalRelayFeed();
  









  const mirrorsFeed = createShellMirrorFeed();
  





  const mounts: ShellPageMount[] = [];
  




  let seenScope: ClientSettingsScopeLike | null = null;
  ctx.effect(() => {
    let disposeWatch: (() => void) | undefined;
    if (typeof ctx.inject !== "function") {
      store.set({ kind: "channel-missing" });
      card.attachUnavailable();
      return () => {};
    }
    ctx.inject(["settingsScope"], (child) => {
      const binder = child.settingsScope;
      if (binder === undefined || typeof binder.bind !== "function") {
        store.set({ kind: "channel-missing" });
        card.attachUnavailable();
        return;
      }
      const scope = binder.bind({ namespace: LOCALE_NAMESPACE });
      seenScope = scope;
      card.attach(scope);
      const readSnapshot = () => {
        const snapshot = scope.getSnapshot();
        if (snapshot.status === "unavailable") {
          
          
          store.set({ kind: "channel-missing" });
          
          
          onboarding.applySnapshot("unavailable", undefined);
          return;
        }
        
        
        
        
        
        
        
        onboarding.applySnapshot(snapshot.status, snapshot.value);
        
        
        
        if (snapshot.value === undefined) return;
        store.applyChannelValue(snapshot.value);
        approvalFeed.applyChannelValue(snapshot.value);
        
        
        
        mirrorsFeed.applyChannelValue(snapshot.value);
      };
      disposeWatch = scope.subscribe(readSnapshot);
      
      
      
      readSnapshot();
    });
    return () => {
      if (disposeWatch !== undefined) disposeWatch();
      seenScope = null;
      card.detach();
    };
  }, "multitask-dispatcher: roster settings watch");

  
  
  
  
  
  
  
  
  
  const writeOnboardingSeen = (): void => {
    writeOnboardingSeenRecord(seenScope, () => onboarding.markSaveFailed());
  };

  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  ctx.slots.inject(TOOL_CALL_TOOLVIEW_SLOT, () => {
    const t = ctx.locale.bind(LOCALE_NAMESPACE);
    for (const toolName of TOOLVIEW_TOOL_NAMES) {
      ctx.slots.register(
        toolviewRegistration(toolName),
        createToolviewComponent(toolName, t),
      );
    }
  });

  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  ctx.slots.inject(SETTINGS_PLUGIN_ITEM_SLOT, () => {
    const t = ctx.locale.bind(LOCALE_NAMESPACE);
    return ctx.slots.register(
      settingsCardRegistration(),
      createPluginSettingsCard(t, card),
    );
  });

  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  const floatingWindow = createFloatingWindowStore();
  ctx.effect(
    () => () => disposeWindowLayer(),
    "multitask-dispatcher: floating window layer",
  );
  ctx.slots.inject(SHELL_OVERLAY_SLOT, () => {
    const t = ctx.locale.bind(LOCALE_NAMESPACE);
    const mount = mountShellPage(ctx, {
      store: onboarding,
      onSeen: writeOnboardingSeen,
      approvalsFeed: approvalFeed,
      mirrorsFeed: mirrorsFeed,
    });
    mounts.push(mount);
    return ctx.slots.register(
      launcherOverlayRegistration(),
      createLauncherChip(
        t,
        floatingWindow,
        mount.store,
        createElement(createDispatcherShell(t, mount.store, mount.hosts)),
      ),
    );
  });

  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  

  return { approvalsFeed: approvalFeed, mirrorsFeed, mounts };
}



























export interface ShellPageMount {
  readonly store: DispatcherShellStore;
  
  readonly seat: RosterStore;
  
  readonly conversation: ConversationStore;
  






  readonly approvals: ApprovalCardsStore;
  
  readonly hosts: ShellHosts;
}







export interface ShellOnboardingWiring {
  readonly store: OnboardingStore;
  readonly onSeen: () => void;
}







export interface ShellApprovalFeedWiring {
  readonly approvalsFeed?: ApprovalRelayFeed;
}







export interface ShellMirrorFeedWiring {
  readonly mirrorsFeed?: ShellMirrorFeed;
}

export function mountShellPage(
  ctx: ClientContext,
  wiring?: ShellOnboardingWiring &
    ShellApprovalFeedWiring &
    ShellMirrorFeedWiring,
): ShellPageMount {
  const onboarding = wiring && wiring.store ? wiring : undefined;
  const approvals =
    wiring && wiring.approvalsFeed !== undefined ? wiring : undefined;
  const mirrors =
    wiring && wiring.mirrorsFeed !== undefined ? wiring : undefined;
  const store = createDispatcherShellStore();
  const seat = createRosterStore();
  const conversation = createConversationStore();
  
  
  
  
  const approvalsStore = createApprovalCardsStore();
  let binding: ShellFeedBinding | undefined;

  
  
  
  
  ctx.effect(() => {
    const feed = approvals?.approvalsFeed;
    if (feed === undefined) return () => {};
    return feed.attach(approvalsStore);
  }, "multitask-dispatcher: shell approval relay feed");

  
  
  
  
  
  
  ctx.effect(() => {
    const feed = mirrors?.mirrorsFeed;
    if (feed === undefined) return () => {};
    return feed.attach(store);
  }, "multitask-dispatcher: shell per-session mirror feed");

  
  
  
  
  
  
  
  
  ctx.effect(() => {
    if (ctx.sessions === undefined) return () => {};
    const bound = bindShellSessionsFeed(store, ctx.sessions, {
      onOpen: (sessionId) => ctx.sessions?.open?.(sessionId),
    });
    binding = bound;
    return bound.dispose;
  }, "multitask-dispatcher: shell sessions feed binding");

  
  
  
  
  
  
  ctx.effect(() => {
    if (ctx.sessions === undefined) return () => {};
    const bound = bindConversationFeed(conversation, ctx.sessions, store);
    return bound.dispose;
  }, "multitask-dispatcher: shell conversation window binding");

  
  
  
  
  const sendTransport = bindCommandTransport({
    remote: () => ctx.remote,
    sessions: () => ctx.sessions,
  });

  
  
  
  
  
  
  
  
  
  
  
  const approvalActions: ApprovalCardActions = {
    onResolve: (card, choice) => submitAccessResolve(sendTransport, card, choice),
  };
  const conversationPane = createConversationPane(
    ctx.locale.bind(LOCALE_NAMESPACE),
    conversation,
    {
      onSend: async (sessionId, text): Promise<ConversationSendOutcome> => {
        try {
          const result = await sendTransport.sendPrompt(sessionId, text);
          return result.kind === "no-channel"
            ? { kind: "no-channel" }
            : { kind: "sent" };
        } catch {
          return { kind: "failed" };
        }
      },
      onLoadOlder: (sessionId) => requestOlder(ctx.sessions, sessionId),
    },
    { cards: approvalsStore, actions: approvalActions },
  );

  
  
  const onRowSteer = (workerId: string): SteerPrefillOutcome =>
    tryPrefillSteer(
      {
        sessions: () => ctx.sessions,
        conversation: () => ctx.conversation,
      },
      workerId,
    );
  const seatPanel = createRosterPanel(
    ctx.locale.bind(LOCALE_NAMESPACE),
    seat,
    onRowSteer,
  );

  
  
  
  ctx.effect(() => {
    const syncSeat = () => {
      const state = store.getBox().state;
      const selectedId =
        state.selection.kind === "session"
          ? state.selection.sessionId
          : null;
      const mirror =
        selectedId === null ? undefined : state.mirrors.get(selectedId);
      seat.set(shellSeatPanelState(mirror) ?? { kind: "waiting" });
    };
    syncSeat();
    return store.subscribe(syncSeat);
  }, "multitask-dispatcher: shell roster seat projection");

  
  
  
  
  
  const onboardingPane = onboarding
    ? createOnboardingPane(
        ctx.locale.bind(LOCALE_NAMESPACE),
        onboarding.store,
        store,
        { onSeen: onboarding.onSeen },
      )
    : undefined;

  
  
  
  
  
  
  
  const RosterSeat = (props: { readonly sessionId: string }): JSX.Element | null =>
    
    
    
    
    shellSeatHostsPanel(store.getBox().state.mirrors.get(props.sessionId))
      ? createElement(seatPanel)
      : null;

  
  
  
  
  
  
  
  
  
  const reportCommandFailure = (
    line: string,
    sessionId: string,
    outcome: unknown,
  ): void => {
    const kind =
      typeof outcome === "object" && outcome !== null
        ? (outcome as { readonly kind?: unknown }).kind
        : undefined;
    if (kind === "executed") return;
    console.warn(
      `[multitask-dispatcher] "${line}" in session ${sessionId} did not reach the host command channel`,
      outcome,
    );
  };

  const hosts: ShellHosts = {
    
    
    
    rosterPanel: RosterSeat,
    
    
    
    
    
    
    
    
    
    
    conversation: conversationPane,
    
    
    onSelectSession: (sessionId) => {
      binding?.open(sessionId);
    },
    
    
    
    onboarding: onboardingPane,
    
    
    
    
    
    
    
    
    
    
    
    
    
    
    
    
    
    
    
    
    onAddDispatcherSession: (sessionId) => {
      void sendTransport
        .sendCommand(sessionId, DISPATCHER_START_LINE)
        .then((result) =>
          reportCommandFailure(DISPATCHER_START_LINE, sessionId, result),
        )
        .catch((error: unknown) =>
          reportCommandFailure(DISPATCHER_START_LINE, sessionId, error),
        );
    },
    onDeleteDispatcherSession: (sessionId) => {
      void sendTransport
        .sendCommand(sessionId, DISPATCHER_STOP_LINE)
        .then((result) =>
          reportCommandFailure(DISPATCHER_STOP_LINE, sessionId, result),
        )
        .catch((error: unknown) =>
          reportCommandFailure(DISPATCHER_STOP_LINE, sessionId, error),
        );
    },
    
    
    
    
    
    
    
    
    
    onCloseDispatcherSession: (sessionId) => {
      void sendTransport
        .sendCommand(sessionId, DISPATCHER_STOP_LINE)
        .then((result) =>
          reportCommandFailure(DISPATCHER_STOP_LINE, sessionId, result),
        )
        .catch((error: unknown) =>
          reportCommandFailure(DISPATCHER_STOP_LINE, sessionId, error),
        );
    },
  };

  return { store, seat, conversation, approvals: approvalsStore, hosts };
}
