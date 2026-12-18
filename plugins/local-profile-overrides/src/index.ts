import { findByProps, findByStoreName } from "@vendetta/metro";
import { React } from "@vendetta/metro/common";
import { after, before } from "@vendetta/patcher";
import { storage } from "@vendetta/plugin";
import { Forms } from "@vendetta/ui/components";
import { findInReactTree } from "@vendetta/utils";
import Settings, { QuickEditSheet } from "./Settings";

export interface UserOverride {
  avatarUrl?: string;
  displayName?: string;
  overrideServerNick?: boolean;
  decorationUrl?: string;
  profileEffectId?: string;
}

storage.overrides ??= {} as Record<string, UserOverride>;

const CUSTOM_DECOR_SKU = "999999999999999999";
const CUSTOM_DECOR_PREFIX = "custom_decor_";
const OFFICIAL_ASSET_REGEX = /^(a_)?[a-f0-9]{16,64}$/i;
const EDITOR_SHEET_KEY = "LocalProfileOverrideEditor";

const patches: (() => void)[] = [];
const patchedSheets = new WeakSet<Function>();

const userCloneCache = new Map<string, { raw: any; sig: string; clone: any }>();
const memberCloneCache = new Map<string, { raw: any; sig: string; clone: any }>();
const profileCloneCache = new Map<string, { raw: any; sig: string; clone: any }>();

export function clearOverrideCache() {
  userCloneCache.clear();
  memberCloneCache.clear();
  profileCloneCache.clear();
}

function safeClone<T extends object>(obj: T, changes: Record<string, any>): T {
  const descriptors = Object.getOwnPropertyDescriptors(obj);
  for (const key of Object.keys(changes)) {
    descriptors[key] = {
      value: changes[key],
      writable: true,
      enumerable: true,
      configurable: true,
    };
  }
  return Object.create(Object.getPrototypeOf(obj), descriptors);
}

function getOverride(target: any): UserOverride | undefined {
  const id = typeof target === "string" ? target : target?.id ?? target?.userId;
  if (!id) return undefined;
  return storage.overrides?.[id];
}

function buildDecorationData(userId: string, rawInput?: string) {
  const val = rawInput?.trim();
  if (!val) return undefined;

  if (OFFICIAL_ASSET_REGEX.test(val)) {
    return { asset: val, skuId: "1144058522808614923" };
  }

  return {
    asset: `${CUSTOM_DECOR_PREFIX}${userId}`,
    skuId: CUSTOM_DECOR_SKU,
  };
}

function extractUserId(props: any): string | undefined {
  if (!props || typeof props !== "object") return undefined;
  if (typeof props.userId === "string") return props.userId;
  if (typeof props.user?.id === "string") return props.user.id;
  if (typeof props.member?.userId === "string") return props.member.userId;
  if (typeof props.message?.author?.id === "string") return props.message.author.id;
  if (Array.isArray(props.channel?.rawRecipients) && props.channel.rawRecipients.length === 1) {
    return props.channel.rawRecipients[0]?.id;
  }
  if (Array.isArray(props.channel?.recipients) && props.channel.recipients.length === 1) {
    return props.channel.recipients[0];
  }
  return undefined;
}

export default {
  onLoad() {
    storage.overrides ??= {};

    // 1. Patch global & server client-side PFPs
    const avatarUrlMod = findByProps("getUserAvatarURL");
    const avatarSourceMod = findByProps("getUserAvatarSource");
    const guildAvatarUrlMod = findByProps("getGuildMemberAvatarURL");
    const guildAvatarSourceMod = findByProps("getGuildMemberAvatarSource");

    const hasAvatarPatch = Boolean(
      avatarUrlMod?.getUserAvatarURL || avatarSourceMod?.getUserAvatarSource
    );

    if (avatarUrlMod?.getUserAvatarURL) {
      patches.push(
        after("getUserAvatarURL", avatarUrlMod, ([user], res) => {
          try {
            const url = getOverride(user)?.avatarUrl?.trim();
            return url || res;
          } catch {
            return res;
          }
        })
      );
    }

    if (avatarSourceMod?.getUserAvatarSource) {
      patches.push(
        after("getUserAvatarSource", avatarSourceMod, ([user], res) => {
          try {
            const url = getOverride(user)?.avatarUrl?.trim();
            return url ? { uri: url } : res;
          } catch {
            return res;
          }
        })
      );
    }

    if (guildAvatarUrlMod?.getGuildMemberAvatarURL) {
      patches.push(
        after("getGuildMemberAvatarURL", guildAvatarUrlMod, ([member], res) => {
          try {
            const url = getOverride(member)?.avatarUrl?.trim();
            return url || res;
          } catch {
            return res;
          }
        })
      );
    }

    if (guildAvatarSourceMod?.getGuildMemberAvatarSource) {
      patches.push(
        after("getGuildMemberAvatarSource", guildAvatarSourceMod, ([member], res) => {
          try {
            const url = getOverride(member)?.avatarUrl?.trim();
            return url ? { uri: url } : res;
          } catch {
            return res;
          }
        })
      );
    }

    // 2. Patch avatar decoration URL resolver
    const decorUrlMod = findByProps("getAvatarDecorationURL");
    if (decorUrlMod?.getAvatarDecorationURL) {
      patches.push(
        after("getAvatarDecorationURL", decorUrlMod, (args, res) => {
          try {
            const decor = args[0]?.avatarDecoration ?? args[0];
            if (
              decor?.skuId === CUSTOM_DECOR_SKU &&
              typeof decor.asset === "string" &&
              decor.asset.startsWith(CUSTOM_DECOR_PREFIX)
            ) {
              const userId = decor.asset.slice(CUSTOM_DECOR_PREFIX.length);
              const customUrl = getOverride(userId)?.decorationUrl?.trim();
              if (customUrl) return customUrl;
            }
          } catch {
            // Fall back to default URL
          }
          return res;
        })
      );
    }

    // 3. Patch UserStore safely (preserving all descriptors & prototype methods)
    const UserStore = findByStoreName("UserStore");
    if (UserStore?.getUser) {
      patches.push(
        after("getUser", UserStore, ([userId], user) => {
          try {
            if (!user || typeof user !== "object") return user;
            const override = getOverride(userId);
            if (!override) return user;

            const customName = override.displayName?.trim() || "";
            const customAvatar = override.avatarUrl?.trim() || "";
            const customDecor = override.decorationUrl?.trim() || "";

            if (!customName && !customAvatar && !customDecor) return user;

            const sig = `${customName}|${Boolean(customAvatar)}|${customDecor}`;
            const cached = userCloneCache.get(userId);
            if (cached && cached.raw === user && cached.sig === sig) {
              return cached.clone;
            }

            const changes: Record<string, any> = {};
            if (customName) changes.globalName = customName;
            if (customAvatar && !user.avatar && hasAvatarPatch) {
              changes.avatar = "custom_local_avatar";
            }
            if (customDecor) {
              changes.avatarDecorationData = buildDecorationData(userId, customDecor);
            }

            const clone = safeClone(user, changes);
            userCloneCache.set(userId, { raw: user, sig, clone });
            return clone;
          } catch {
            return user;
          }
        })
      );
    }

    // 4. Patch GuildMemberStore safely
    const GuildMemberStore = findByStoreName("GuildMemberStore");
    if (GuildMemberStore?.getNick) {
      patches.push(
        after("getNick", GuildMemberStore, ([, userId], res) => {
          try {
            const override = getOverride(userId);
            if (override?.overrideServerNick && override.displayName?.trim()) {
              return override.displayName.trim();
            }
          } catch {
            // Fall back
          }
          return res;
        })
      );
    }

    if (GuildMemberStore?.getMember) {
      patches.push(
        after("getMember", GuildMemberStore, ([guildId, userId], member) => {
          try {
            if (!member || typeof member !== "object") return member;
            const override = getOverride(userId);
            if (!override) return member;

            const customName = override.overrideServerNick
              ? override.displayName?.trim() || ""
              : "";
            const customDecor = override.decorationUrl?.trim() || "";

            if (!customName && !customDecor) return member;

            const key = `${guildId}:${userId}`;
            const sig = `${customName}|${customDecor}`;
            const cached = memberCloneCache.get(key);
            if (cached && cached.raw === member && cached.sig === sig) {
              return cached.clone;
            }

            const changes: Record<string, any> = {};
            if (customName) changes.nick = customName;
            if (customDecor) {
              changes.avatarDecorationData = buildDecorationData(userId, customDecor);
            }

            const clone = safeClone(member, changes);
            memberCloneCache.set(key, { raw: member, sig, clone });
            return clone;
          } catch {
            return member;
          }
        })
      );
    }

    // 5. Patch UserProfileStore safely
    const UserProfileStore = findByStoreName("UserProfileStore");
    if (UserProfileStore?.getUserProfile) {
      patches.push(
        after("getUserProfile", UserProfileStore, ([userId], profile) => {
          try {
            if (!profile || typeof profile !== "object") return profile;
            const effectId = getOverride(userId)?.profileEffectId?.trim();
            if (!effectId) return profile;

            const cached = profileCloneCache.get(userId);
            if (cached && cached.raw === profile && cached.sig === effectId) {
              return cached.clone;
            }

            const clone = safeClone(profile, {
              profileEffectId: effectId,
              profileEffect: { id: effectId },
            });

            profileCloneCache.set(userId, { raw: profile, sig: effectId, clone });
            return clone;
          } catch {
            return profile;
          }
        })
      );
    }

    // 6. Add "Edit Local Profile" to user/message/DM action sheets
    const LazyActionSheet = findByProps("openLazy", "hideActionSheet");
    const ActionSheetRow = findByProps("ActionSheetRow")?.ActionSheetRow;
    const FormRow = Forms?.FormRow;

    if (LazyActionSheet?.openLazy) {
      let lastSheetUserId: string | undefined;

      patches.push(
        before("openLazy", LazyActionSheet, ([component, key, sheetProps]) => {
          try {
            if (key === EDITOR_SHEET_KEY) return;

            const sheetUserId = extractUserId(sheetProps);
            const keyName = String(key ?? "");
            if (
              !sheetUserId ||
              !/(user|profile|member|message|longpress|dm|channel|overflow)/i.test(keyName)
            ) {
              return;
            }

            lastSheetUserId = sheetUserId;

            component?.then?.((instance: any) => {
              if (!instance) return;

              const isMemo =
                typeof instance.default === "object" &&
                typeof instance.default?.type === "function";
              const targetObj = isMemo ? instance.default : instance;
              const targetKey = isMemo ? "type" : "default";
              const targetFn = targetObj?.[targetKey];

              if (typeof targetFn !== "function" || patchedSheets.has(targetFn)) return;
              patchedSheets.add(targetFn);

              patches.push(
                after(targetKey, targetObj, (args, res) => {
                  try {
                    const uid = extractUserId(args?.[0]) ?? lastSheetUserId;
                    if (!uid || !res) return;

                    const rowContainer = findInReactTree(res, (node: any) => {
                      const kids = node?.props?.children;
                      if (!Array.isArray(kids) || Object.isFrozen(kids)) return false;
                      return kids.some(
                        (c: any) =>
                          (ActionSheetRow && c?.type === ActionSheetRow) ||
                          c?.type?.name === "ActionSheetRow" ||
                          c?.type?.displayName === "ActionSheetRow" ||
                          (FormRow && c?.type === FormRow) ||
                          typeof c?.props?.label === "string"
                      );
                    });

                    if (!rowContainer) return;

                    const alreadyAdded = rowContainer.props.children.some(
                      (c: any) => c?.key === "local-profile-override-btn"
                    );
                    if (alreadyAdded) return;

                    const RowComponent = ActionSheetRow ?? FormRow;
                    if (!RowComponent) return;

                    const openEditor = () => {
                      LazyActionSheet.hideActionSheet?.();
                      setTimeout(() => {
                        LazyActionSheet.openLazy(
                          Promise.resolve({ default: QuickEditSheet }),
                          EDITOR_SHEET_KEY,
                          { userId: uid }
                        );
                      }, 150);
                    };

                    rowContainer.props.children.push(
                      React.createElement(RowComponent, {
                        key: "local-profile-override-btn",
                        label: "Edit Local Profile",
                        onPress: openEditor,
                      })
                    );
                  } catch {
                    // Never crash Discord menus
                  }
                })
              );
            });
          } catch {
            // Never block openLazy
          }
        })
      );
    }
  },

  onUnload() {
    for (const unpatch of patches) unpatch();
    patches.length = 0;
    clearOverrideCache();
  },

  settings: Settings,
};
