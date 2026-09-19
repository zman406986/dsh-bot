



















































































import type {
  ClientContext,
  ClientSettingsScopeLike,
} from "./context.js";
import {
  LOCALE_NAMESPACE,
  localeDictionary,
  SHELL_OVERLAY_SLOT,
  rosterOverlayRegistration,
} from "./overlay.js";
import {
  CAPSULE_STOP_MESSAGE_KEY,
  activationOutcomeCopyKey,
  bindCommandTransport,
  createCapsuleActionStatus,
  sendActivationIntent,
  tryPrefillSteer,
  type SteerPrefillOutcome,
} from "./actions.js";
import {
  createDispatcherCapsule
} from "./capsule.js";
import {
  createCapsuleFooterStore,
  createCapsuleStore,
  type CapsuleFooterStore,
  type CapsuleStore,
  type OnActivationIntent,
} from "./capsule-store.js";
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
  MAIN_PAGE_SLOT,
  ROOT_FRAME_SLOT,
  SHELL_PAGE_KEY,
  createShellLauncherLayout,
  openShellPage,
  shellLauncherRegistration,
  shellPageRegistration,
  shellRootRegistration,
  shellSeatHostsPanel,
  shellSeatPanelState,
} from "./shell-mount.js";
import {
  createDispatcherShell,
  createShellLauncher,
  type ShellHosts,
} from "./shell.js";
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
  createConversationPane,
  type ConversationSendOutcome,
} from "./conversation.js";
import {
  createOnboardingStore,
  writeOnboardingSeenRecord,
  type OnboardingStore,
} from "./onboarding.js";
import { createOnboardingPane } from "./onboarding-pane.js";















export const inject: readonly string[] = [
  "slots",
  "locale",
  "sessions",
  "remote",
  "conversation",
];






export function apply(ctx: ClientContext): void {
  applyClientModule(
    ctx,
    createRosterStore(),
    createCapsuleStore(),
    createCapsuleFooterStore(),
    createSettingsCardStore(),
  );
}













export function applyClientModule(
  ctx: ClientContext,
  store: RosterStore,
  capsule: CapsuleStore = createCapsuleStore(),
  footer: CapsuleFooterStore = createCapsuleFooterStore(),
  card: SettingsCardStore = createSettingsCardStore(),
  onboarding: OnboardingStore = createOnboardingStore(),
): void {
  
  
  ctx.effect(
    () => ctx.locale.register(LOCALE_NAMESPACE, localeDictionary),
    "multitask-dispatcher: locale dictionaries",
  );

  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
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
          
          
          onboarding.applyDocument(undefined);
          return;
        }
        onboarding.applyDocument(snapshot.value);
        
        
        
        if (snapshot.value === undefined) return;
        store.applyChannelValue(snapshot.value);
        footer.applyChannelValue(snapshot.value);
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

  
  
  
  
  
  ctx.slots.inject(SHELL_OVERLAY_SLOT, () => {
    const t = ctx.locale.bind(LOCALE_NAMESPACE);

    
    
    
    
    const transport = bindCommandTransport({
      remote: () => ctx.remote,
      sessions: () => ctx.sessions,
    });
    const actionStatus = createCapsuleActionStatus();
    const currentSessionId = () => ctx.sessions?.list.getSnapshot().current;
    const onActivationIntent: OnActivationIntent = (intent) => {
      
      
      actionStatus.set(null);
      const seat = ctx.locale.bind(LOCALE_NAMESPACE);
      void sendActivationIntent(
        transport,
        currentSessionId,
        intent,
        seat(CAPSULE_STOP_MESSAGE_KEY),
      ).then((outcome) => actionStatus.set(activationOutcomeCopyKey(outcome)));
    };
    const onRowSteer = (workerId: string): SteerPrefillOutcome =>
      tryPrefillSteer(
        {
          sessions: () => ctx.sessions,
          conversation: () => ctx.conversation,
        },
        workerId,
      );

    ctx.slots.register(
      rosterOverlayRegistration(),
      createDispatcherCapsule(
        t,
        store,
        capsule,
        onActivationIntent,
        actionStatus,
        onRowSteer,
        footer,
      ),
    );
  });

  
  
  
  
  
  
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

  

  
  
  
  
  
  
  
  
  
  
  const launcherLayout = createShellLauncherLayout(SHELL_PAGE_KEY);
  ctx.effect(() => {
    launcherLayout.setFace(undefined);
    if (typeof ctx.inject !== "function") return () => {};
    ctx.inject(["layout"], (child) => {
      launcherLayout.setFace(child.layout);
      
      
      
      return () => launcherLayout.setFace(undefined);
    });
    return () => launcherLayout.setFace(undefined);
  }, "multitask-dispatcher: shell launcher layout watch");

  ctx.slots.inject(SHELL_OVERLAY_SLOT, () => {
    const t = ctx.locale.bind(LOCALE_NAMESPACE);
    return ctx.slots.register(
      shellLauncherRegistration(),
      createShellLauncher(t, () => launcherLayout.open()),
    );
  });

  
  
  
  
  
  
  ctx.slots.inject(MAIN_PAGE_SLOT, () => {
    const t = ctx.locale.bind(LOCALE_NAMESPACE);
    const mount = mountShellPage(ctx, {
      store: onboarding,
      onSeen: writeOnboardingSeen,
    });
    return ctx.slots.register(
      shellPageRegistration(),
      createDispatcherShell(t, mount.store, mount.hosts),
    );
  });

  

  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  ctx.slots.inject(ROOT_FRAME_SLOT, () => {
    const t = ctx.locale.bind(LOCALE_NAMESPACE);
    const mount = mountShellPage(ctx, {
      store: onboarding,
      onSeen: writeOnboardingSeen,
    });
    return ctx.slots.register(
      shellRootRegistration(),
      createDispatcherShell(t, mount.store, mount.hosts),
    );
  });
}























export interface ShellPageMount {
  readonly store: DispatcherShellStore;
  
  readonly seat: RosterStore;
  
  readonly conversation: ConversationStore;
  
  readonly hosts: ShellHosts;
}







export interface ShellOnboardingWiring {
  readonly store: OnboardingStore;
  readonly onSeen: () => void;
}

export function mountShellPage(
  ctx: ClientContext,
  onboarding?: ShellOnboardingWiring,
): ShellPageMount {
  const store = createDispatcherShellStore();
  const seat = createRosterStore();
  const conversation = createConversationStore();
  let binding: ShellFeedBinding | undefined;

  
  
  
  
  
  
  
  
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

  const hosts: ShellHosts = {
    
    
    
    rosterPanel: (sessionId) =>
      shellSeatHostsPanel(store.getBox().state.mirrors.get(sessionId))
        ? seatPanel()
        : null,
    
    
    
    
    
    
    
    
    conversation: (sessionId) => conversationPane({ sessionId }),
    
    
    onSelectSession: (sessionId) => {
      binding?.open(sessionId);
    },
    
    
    
    onboarding: onboardingPane,
  };

  return { store, seat, conversation, hosts };
}
