

































































import { createElement } from "react";
import type { JSX } from "react";
import type {
  ClientContext,
  ClientConversationLike,
  ClientRemoteLike,
  ClientSessionsLike,
} from "./context.js";
import {
  LOCALE_NAMESPACE,
  localeDictionary,
} from "./overlay.js";
import {
  bindCommandTransport,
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
  PLUGINS_ROW_CONFIG_SLOT,
  createSettingsCardStore,
  settingsCardRegistration,
  type SettingsCardStore,
} from "./settings-card-store.js";
import { createPluginSettingsCard } from "./settings-card.js";
import {
  createModelCatalogFeed,
  type ModelCatalogFeed,
  type ModelCatalogRemoteLike,
} from "./model-catalog-feed.js";
import { createRosterPanel } from "./panel.js";
import {
  shellSeatHostsPanel,
  shellSeatPanelState,
} from "./shell-mount.js";
import type { ShellHosts } from "./shell.js";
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
  createShellMirrorFeed,
  type ShellMirrorFeed,
} from "./shell-mirror-feed.js";
import {
  createConversationPane,
  type ConversationSendOutcome,
} from "./conversation.js";
import {
  createOnboardingStore,
  type OnboardingStore,
} from "./onboarding.js";
import { createOnboardingPane } from "./onboarding-pane.js";
import {
  createDispatcherClassGlyph,
  dispatcherGlyphRegistration,
} from "./session-kind.js";
import {
  createComposerModelMenu,
  composerModelMenuRegistration,
} from "./model-menu.js";




















export const inject: readonly string[] = ["slots", "locale"];






export function apply(ctx: ClientContext): void {
  applyClientModule(
    ctx,
    createRosterStore(),
    createSettingsCardStore(),
  );
}




















export interface ClientModuleComposition {
  
  readonly mirrorsFeed: ShellMirrorFeed;
  readonly mounts: readonly ShellPageMount[];
}












export function applyClientModule(
  ctx: ClientContext,
  store: RosterStore,
  card: SettingsCardStore = createSettingsCardStore(),
  onboarding: OnboardingStore = createOnboardingStore(),
  catalog: ModelCatalogFeed = createModelCatalogFeed(() => catalogRemoteOf(ctx)),
): ClientModuleComposition {
  
  
  ctx.effect(
    () => ctx.locale.register(LOCALE_NAMESPACE, localeDictionary),
    "multitask-dispatcher: locale dictionaries",
  );

  
  
  
  
  
  
  




  const mirrorsFeed = createShellMirrorFeed();
  
  const mounts: ShellPageMount[] = [];

  
  
  
  

  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  ctx.slots.inject(TOOL_CALL_TOOLVIEW_SLOT, () => {
    const t = ctx.locale.bind(LOCALE_NAMESPACE);
    for (const toolName of TOOLVIEW_TOOL_NAMES) {
      ctx.slots.register(
        toolviewRegistration(toolName),
        createToolviewComponent(toolName, t),
      );
    }
  });

  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  ctx.effect(
    () => () => catalog.dispose(),
    "multitask-dispatcher: settings card model catalog",
  );
  ctx.slots.inject(PLUGINS_ROW_CONFIG_SLOT, () => {
    const t = ctx.locale.bind(LOCALE_NAMESPACE);
    return ctx.slots.register(
      settingsCardRegistration(),
      createPluginSettingsCard(t, card, catalog),
    );
  });

  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  ctx.slots.inject(
    dispatcherGlyphRegistration().name,
    () => {
      const t = ctx.locale.bind(LOCALE_NAMESPACE);
      return ctx.slots.register(
        dispatcherGlyphRegistration(),
        createDispatcherClassGlyph(t),
      );
    },
  );

  
  
  
  
  
  
  
  ctx.slots.inject(
    composerModelMenuRegistration().name,
    () => {
      const t = ctx.locale.bind(LOCALE_NAMESPACE);
      return ctx.slots.register(
        composerModelMenuRegistration(),
        createComposerModelMenu(t),
      );
    },
  );

  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  

  return { mirrorsFeed, mounts };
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







export interface ShellMirrorFeedWiring {
  readonly mirrorsFeed?: ShellMirrorFeed;
}

















function catalogRemoteOf(ctx: ClientContext): ModelCatalogRemoteLike | undefined {
  const session = resolveShellService<ClientRemoteLike["session"]>(ctx, "remote.session");
  if (session !== undefined && session !== null && typeof session.modelCatalog === "function") {
    return { session };
  }
  const remote = resolveShellService<ClientRemoteLike>(ctx, "remote");
  return remote === undefined || remote === null ? undefined : remote;
}

export function resolveShellService<T>(
  ctx: ClientContext,
  name: string,
): T | undefined {
  const get = (ctx as { get?: unknown }).get;
  if (typeof get === "function") {
    try {
      const value = (get as (name: string) => unknown).call(ctx, name);
      if (value !== undefined) return value as T;
    } catch {
      
    }
  }
  try {
    const value = (ctx as unknown as Record<string, unknown>)[name];
    return value === undefined ? undefined : (value as T);
  } catch {
    return undefined;
  }
}

export function mountShellPage(
  ctx: ClientContext,
  wiring?: ShellOnboardingWiring & ShellMirrorFeedWiring,
): ShellPageMount {
  const onboarding = wiring && wiring.store ? wiring : undefined;
  const mirrors =
    wiring && wiring.mirrorsFeed !== undefined ? wiring : undefined;
  const store = createDispatcherShellStore();
  const seat = createRosterStore();
  const conversation = createConversationStore();
  let binding: ShellFeedBinding | undefined;

  





  const bindSessionFeeds = (sessions: ClientSessionsLike): (() => void) => {
    const shellFeed = bindShellSessionsFeed(store, sessions);
    binding = shellFeed;
    const conversationFeed = bindConversationFeed(
      conversation,
      sessions,
      store,
    );
    return () => {
      conversationFeed.dispose();
      shellFeed.dispose();
      if (binding === shellFeed) binding = undefined;
    };
  };

  
  
  
  
  const sessionsOf = (): ClientSessionsLike | undefined =>
    resolveShellService<ClientSessionsLike>(ctx, "sessions");
  const conversationServiceOf = (): ClientConversationLike | undefined =>
    resolveShellService<ClientConversationLike>(ctx, "conversation");
  





  const remoteOf = (): ClientRemoteLike | undefined => {
    const commands = resolveShellService<ClientRemoteLike["commands"]>(
      ctx,
      "remote.commands",
    );
    if (
      commands !== undefined &&
      commands !== null &&
      typeof commands.execute === "function"
    ) {
      return { commands };
    }
    return resolveShellService<ClientRemoteLike>(ctx, "remote");
  };

  
  
  
  
  
  
  ctx.effect(() => {
    const feed = mirrors?.mirrorsFeed;
    if (feed === undefined) return () => {};
    return feed.attach(store);
  }, "multitask-dispatcher: shell per-session mirror feed");

  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  
  const watchSessions = (): boolean => {
    const inject = ctx.inject;
    if (typeof inject !== "function") return false;
    try {
      ctx.effect(() => {
        const fiber = inject.call(ctx, ["sessions"], (injected) => {
          const sessions = resolveShellService<ClientSessionsLike>(
            injected,
            "sessions",
          );
          if (sessions === undefined) return () => {};
          return bindSessionFeeds(sessions);
        }) as { dispose?: unknown } | undefined;
        return () => {
          const dispose = fiber?.dispose;
          if (typeof dispose === "function") void dispose.call(fiber);
        };
      }, "multitask-dispatcher: shell sessions dependency");
      return true;
    } catch {
      return false; 
    }
  };

  if (!watchSessions()) {
    ctx.effect(() => {
      let disposeFeeds: (() => void) | undefined;
      
      
      let bindingNow = false;
      const bindIfReady = (): void => {
        if (disposeFeeds !== undefined || bindingNow) return;
        const sessions = sessionsOf();
        if (sessions === undefined) return;
        bindingNow = true;
        try {
          disposeFeeds = bindSessionFeeds(sessions);
        } finally {
          bindingNow = false;
        }
      };
      bindIfReady();
      const unsubscribe = store.subscribe(bindIfReady);
      return () => {
        unsubscribe();
        disposeFeeds?.();
        disposeFeeds = undefined;
      };
    }, "multitask-dispatcher: shell sessions feed binding");
  }

  
  
  
  
  const sendTransport = bindCommandTransport({
    remote: remoteOf,
    sessions: sessionsOf,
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
      onLoadOlder: (sessionId) => requestOlder(sessionsOf(), sessionId),
    },
  );

  
  
  
  
  const currentSessionId = (): string | undefined => {
    const selection = store.getBox().state.selection;
    return selection.kind === "session" ? selection.sessionId : undefined;
  };
  const onRowSteer = (workerId: string): SteerPrefillOutcome =>
    tryPrefillSteer(
      {
        sessions: sessionsOf,
        conversation: conversationServiceOf,
        currentSessionId,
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

  const hosts: ShellHosts = {
    
    
    
    rosterPanel: RosterSeat,
    
    
    
    
    
    
    
    
    
    
    conversation: conversationPane,
    
    
    onSelectSession: (sessionId) => {
      binding?.open(sessionId);
    },
    
    
    
    onboarding: onboardingPane,
  };

  return { store, seat, conversation, hosts };
}
